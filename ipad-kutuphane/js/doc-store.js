// PDF dosyaları için izole OPFS depolama katmanı: tipnot_k1/docs/<id>.pdf
// Büyük (200+ MB) PDF'ler için tek seferde arrayBuffer() çekmeden parça parça (4 MB) yazar.
// createWritable yoksa audio-store.js'teki OPFS Worker (createSyncAccessHandle) desenini kullanır.

import { OPFS_ROOT_DIR, OPFS_DOCS_SUBDIR, PDF_CHUNK_BYTES } from './storage-config.js';

let workerInstance = null;
let workerMsgId = 0;
const workerPending = new Map();

function hasOpfs() {
  return Boolean(navigator.storage && typeof navigator.storage.getDirectory === 'function');
}

async function getDocsDir(create = true) {
  if (!hasOpfs()) {
    throw new Error('OPFS desteklenmiyor');
  }
  const root = await navigator.storage.getDirectory();
  const appRoot = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create });
  return appRoot.getDirectoryHandle(OPFS_DOCS_SUBDIR, { create });
}

function getOpfsWorker() {
  if (workerInstance) return workerInstance;
  workerInstance = new Worker(new URL('./opfs-worker.js', import.meta.url));
  workerInstance.onmessage = (ev) => {
    const { id, ok, error, ...rest } = ev.data || {};
    const entry = workerPending.get(id);
    if (!entry) return;
    workerPending.delete(id);
    if (ok) entry.resolve(rest);
    else entry.reject(new Error(error || 'OPFS Worker hatası'));
  };
  workerInstance.onerror = (err) => {
    const broken = workerInstance;
    workerInstance = null;
    try {
      if (broken) broken.terminate();
    } catch (_) {}
    for (const [, entry] of workerPending) {
      entry.reject(new Error((err && err.message) || 'OPFS Worker çöktü'));
    }
    workerPending.clear();
  };
  return workerInstance;
}

function callWorker(payload, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = ++workerMsgId;
    const timer = setTimeout(() => {
      workerPending.delete(id);
      reject(new Error('OPFS Worker zaman aşımı'));
    }, 30000);

    workerPending.set(id, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });

    try {
      getOpfsWorker().postMessage(
        { id, rootDir: OPFS_ROOT_DIR, subDir: OPFS_DOCS_SUBDIR, ...payload },
        transfer
      );
    } catch (err) {
      clearTimeout(timer);
      workerPending.delete(id);
      reject(err);
    }
  });
}

async function* iterateChunks(fileOrBlob, chunkBytes = PDF_CHUNK_BYTES) {
  const step = Math.max(64 * 1024, Math.floor(Number(chunkBytes) || PDF_CHUNK_BYTES));

  if (fileOrBlob instanceof ArrayBuffer) {
    const view = new Uint8Array(fileOrBlob);
    if (view.byteLength === 0) return;
    for (let offset = 0; offset < view.byteLength; offset += step) {
      yield view.slice(offset, Math.min(view.byteLength, offset + step));
    }
    return;
  }

  if (ArrayBuffer.isView(fileOrBlob)) {
    const view = new Uint8Array(fileOrBlob.buffer, fileOrBlob.byteOffset, fileOrBlob.byteLength);
    if (view.byteLength === 0) return;
    for (let offset = 0; offset < view.byteLength; offset += step) {
      yield view.slice(offset, Math.min(view.byteLength, offset + step));
    }
    return;
  }

  // Tercih: Blob.slice ile sabit 4 MB parçalar (tek seferde RAM patlamasını kesin engeller)
  if (fileOrBlob && typeof fileOrBlob.slice === 'function' && typeof fileOrBlob.size === 'number') {
    const total = fileOrBlob.size;
    for (let offset = 0; offset < total; offset += step) {
      const part = fileOrBlob.slice(offset, Math.min(total, offset + step));
      const buf = await part.arrayBuffer();
      yield new Uint8Array(buf);
    }
    return;
  }

  // Yedek: ReadableStream (file.stream())
  if (fileOrBlob && typeof fileOrBlob.stream === 'function') {
    const reader = fileOrBlob.stream().getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          yield value instanceof Uint8Array
            ? value
            : new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch (_) {}
    }
    return;
  }

  throw new Error('Desteklenmeyen PDF veri kaynağı');
}

async function writeViaWritable(dir, fh, filename, fileOrBlob, chunkBytes) {
  const writable = await fh.createWritable();
  let totalBytes = 0;
  let chunks = 0;
  try {
    for await (const chunk of iterateChunks(fileOrBlob, chunkBytes)) {
      await writable.write(chunk);
      totalBytes += chunk.byteLength;
      chunks += 1;
    }
    await writable.close();
  } catch (writeErr) {
    await writable.abort().catch(() => {});
    await dir.removeEntry(filename).catch(() => {});
    throw writeErr;
  }
  return { bytes: totalBytes, chunks, backend: 'opfs-writable' };
}

async function writeViaWorkerSync(dir, filename, fileOrBlob, chunkBytes) {
  if (typeof Worker === 'undefined') {
    throw new Error('OPFS createWritable ve Worker desteklenmiyor');
  }
  let offset = 0;
  let chunks = 0;
  try {
    for await (const chunk of iterateChunks(fileOrBlob, chunkBytes)) {
      const copy = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
      await callWorker(
        {
          op: 'writeChunk',
          filename,
          buffer: copy,
          offset,
          truncate: offset === 0,
        },
        [copy]
      );
      offset += chunk.byteLength;
      chunks += 1;
    }
    // 0 baytlık uç durum için dosyayı sıfırla
    if (chunks === 0) {
      const empty = new ArrayBuffer(0);
      await callWorker({ op: 'writeChunk', filename, buffer: empty, offset: 0, truncate: true }, [
        empty,
      ]);
    }
  } catch (err) {
    await dir.removeEntry(filename).catch(() => {});
    await callWorker({ op: 'delete', filename }).catch(() => {});
    throw err;
  }
  return { bytes: offset, chunks, backend: 'opfs-worker-sync' };
}

export async function writePdfFile(id, fileOrBlob, chunkBytes = PDF_CHUNK_BYTES) {
  const dir = await getDocsDir(true);
  const filename = `${id}.pdf`;
  const fh = await dir.getFileHandle(filename, { create: true });

  if (typeof fh.createWritable === 'function') {
    try {
      return await writeViaWritable(dir, fh, filename, fileOrBlob, chunkBytes);
    } catch (err) {
      // Kota veya disk hatasıysa worker ile tekrar deneme; hemen hatayı bildir
      if (err && (err.name === 'QuotaExceededError' || /quota|kota|space|disk/i.test(err.message || ''))) {
        throw err;
      }
      // createWritable desteklenmiyormuş gibi davranan Safari sürümlerinde worker dene
      if (typeof Worker !== 'undefined') {
        try {
          return await writeViaWorkerSync(dir, filename, fileOrBlob, chunkBytes);
        } catch (_) {
          throw err;
        }
      }
      throw err;
    }
  }

  return writeViaWorkerSync(dir, filename, fileOrBlob, chunkBytes);
}

export async function readPdfFile(id, displayName = null) {
  if (!hasOpfs()) return null;
  const filename = `${id}.pdf`;
  const outName = displayName || filename;
  try {
    const dir = await getDocsDir(false);
    const fh = await dir.getFileHandle(filename, { create: false });
    const file = await fh.getFile();
    return new File([file], outName, { type: 'application/pdf' });
  } catch (_) {
    return null;
  }
}

export async function hasPdfFile(id) {
  if (!hasOpfs()) return false;
  try {
    const dir = await getDocsDir(false);
    await dir.getFileHandle(`${id}.pdf`, { create: false });
    return true;
  } catch (_) {
    return false;
  }
}

export async function deletePdfFile(id) {
  if (!hasOpfs()) return false;
  const filename = `${id}.pdf`;
  try {
    const dir = await getDocsDir(false);
    await dir.removeEntry(filename);
    return true;
  } catch (_) {
    if (typeof Worker !== 'undefined') {
      try {
        await callWorker({ op: 'delete', filename });
        return true;
      } catch (_) {}
    }
    return false;
  }
}
