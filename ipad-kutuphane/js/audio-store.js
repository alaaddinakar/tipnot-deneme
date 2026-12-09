// Ses parçası depolama katmanı:
// Öncelik: 1) OPFS createWritable -> 2) OPFS Worker createSyncAccessHandle -> 3) IndexedDB

import { hasIndexedDB, putAudioBlob, getAudioBlob, deleteAudioBlob } from './db.js';
import { OPFS_ROOT_DIR, OPFS_AUDIO_SUBDIR } from './storage-config.js';

let activeBackend = 'yok';
let workerInstance = null;
let workerMsgId = 0;
const workerPending = new Map();

const capabilities = {
  opfsGetDirectory: false,
  opfsCreateWritable: false,
  opfsWorkerSyncHandle: false,
  indexedDB: hasIndexedDB(),
  activeBackend: 'yok',
  notes: [],
};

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
      entry.reject(new Error(err.message || 'OPFS Worker çöktü'));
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
    }, 15000);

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
        { id, rootDir: OPFS_ROOT_DIR, subDir: OPFS_AUDIO_SUBDIR, ...payload },
        transfer
      );
    } catch (err) {
      clearTimeout(timer);
      workerPending.delete(id);
      reject(err);
    }
  });
}

async function getAudioDirMain() {
  const root = await navigator.storage.getDirectory();
  const appRoot = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
  return appRoot.getDirectoryHandle(OPFS_AUDIO_SUBDIR, { create: true });
}

export async function initAudioStore() {
  capabilities.opfsGetDirectory = Boolean(
    navigator.storage && typeof navigator.storage.getDirectory === 'function'
  );

  // 1) OPFS createWritable kontrolü
  if (capabilities.opfsGetDirectory) {
    try {
      const dir = await getAudioDirMain();
      const fh = await dir.getFileHandle('.probe-writable', { create: true });
      if (typeof fh.createWritable === 'function') {
        const writable = await fh.createWritable();
        await writable.write(new Uint8Array([1, 2, 3]));
        await writable.close();
        capabilities.opfsCreateWritable = true;
      }
      await dir.removeEntry('.probe-writable').catch(() => {});
    } catch (err) {
      capabilities.notes.push('OPFS createWritable yok/hata: ' + err.message);
    }

    // 2) Worker içinde createSyncAccessHandle kontrolü (Safari/iPadOS için kritik)
    if (!capabilities.opfsCreateWritable && typeof Worker !== 'undefined') {
      try {
        await callWorker({ op: 'probe' });
        capabilities.opfsWorkerSyncHandle = true;
      } catch (err) {
        capabilities.notes.push('OPFS Worker sync yok/hata: ' + err.message);
      }
    }
  }

  if (capabilities.opfsCreateWritable) {
    activeBackend = 'opfs-writable';
  } else if (capabilities.opfsWorkerSyncHandle) {
    activeBackend = 'opfs-worker-sync';
  } else if (capabilities.indexedDB) {
    activeBackend = 'indexeddb';
  } else {
    activeBackend = 'yok';
  }

  capabilities.activeBackend = activeBackend;
  return { ...capabilities };
}

export function getAudioStoreInfo() {
  return { ...capabilities };
}

export async function writeAudioSegment(dosya, blob) {
  const buf = await blob.arrayBuffer();

  if (activeBackend === 'opfs-writable') {
    try {
      const dir = await getAudioDirMain();
      const fh = await dir.getFileHandle(dosya, { create: true });
      const writable = await fh.createWritable();
      try {
        await writable.write(buf);
        await writable.close();
      } catch (writeErr) {
        await writable.abort().catch(() => {});
        throw writeErr;
      }
      return { backend: 'opfs-writable', bytes: buf.byteLength };
    } catch (err) {
      capabilities.notes.push('opfs-writable yazma hatası, yedek deneniyor: ' + err.message);
    }
  }

  if (activeBackend === 'opfs-worker-sync' || capabilities.opfsWorkerSyncHandle) {
    try {
      const copy = buf.slice(0);
      await callWorker({ op: 'write', filename: dosya, buffer: copy }, [copy]);
      return { backend: 'opfs-worker-sync', bytes: buf.byteLength };
    } catch (err) {
      capabilities.notes.push('opfs-worker-sync yazma hatası, IDB deneniyor: ' + err.message);
    }
  }

  if (capabilities.indexedDB) {
    await putAudioBlob(dosya, blob, blob.type);
    return { backend: 'indexeddb', bytes: blob.size };
  }

  throw new Error('Kullanılabilir ses deposu yok');
}

export async function readAudioSegment(dosya, mimeType = 'audio/mp4', preferredBackend = null) {
  const order = [];
  if (preferredBackend) order.push(preferredBackend);
  for (const b of [activeBackend, 'opfs-writable', 'opfs-worker-sync', 'indexeddb']) {
    if (b && b !== 'yok' && !order.includes(b)) order.push(b);
  }

  for (const backend of order) {
    try {
      if (backend === 'opfs-writable' && capabilities.opfsGetDirectory) {
        const dir = await getAudioDirMain();
        const fh = await dir.getFileHandle(dosya, { create: false });
        const file = await fh.getFile();
        return new File([file], dosya, { type: mimeType || file.type || 'audio/mp4' });
      }

      if (backend === 'opfs-worker-sync' && capabilities.opfsGetDirectory) {
        // Ana iş parçacığından fh.getFile() genelde OPFS'de okuma için doğrudan çalışır
        try {
          const dir = await getAudioDirMain();
          const fh = await dir.getFileHandle(dosya, { create: false });
          const file = await fh.getFile();
          return new File([file], dosya, { type: mimeType || file.type || 'audio/mp4' });
        } catch (_) {
          const res = await callWorker({ op: 'read', filename: dosya });
          return new File([res.buffer], dosya, { type: mimeType || 'audio/mp4' });
        }
      }

      if (backend === 'indexeddb' && capabilities.indexedDB) {
        const rec = await getAudioBlob(dosya);
        if (rec && rec.blob) {
          return new File([rec.blob], dosya, { type: mimeType || rec.mimeType || 'audio/mp4' });
        }
      }
    } catch (_) {
      // Sonraki depoyu dene
    }
  }

  throw new Error(`Ses dosyası bulunamadı: ${dosya}`);
}

export async function deleteAudioSegment(dosya) {
  if (capabilities.opfsGetDirectory) {
    try {
      const dir = await getAudioDirMain();
      await dir.removeEntry(dosya);
    } catch (_) {
      if (capabilities.opfsWorkerSyncHandle) {
        await callWorker({ op: 'delete', filename: dosya }).catch(() => {});
      }
    }
  }
  if (capabilities.indexedDB) {
    await deleteAudioBlob(dosya).catch(() => {});
  }
}
