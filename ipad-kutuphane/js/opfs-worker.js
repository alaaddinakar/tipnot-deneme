// OPFS Worker: iPad Safari'de createWritable yoksa createSyncAccessHandle ile diske yazar

const DEFAULT_ROOT_DIR = 'tipnot_k1';
const DEFAULT_SUB_DIR = 'tipnot-audio';

async function getTargetDir(rootDir = DEFAULT_ROOT_DIR, subDir = DEFAULT_SUB_DIR, create = true) {
  if (!self.navigator || !self.navigator.storage || typeof self.navigator.storage.getDirectory !== 'function') {
    throw new Error('Worker içinde OPFS yok');
  }
  const root = await self.navigator.storage.getDirectory();
  const appRoot = await root.getDirectoryHandle(rootDir || DEFAULT_ROOT_DIR, { create });
  return appRoot.getDirectoryHandle(subDir || DEFAULT_SUB_DIR, { create });
}

let opQueue = Promise.resolve();

self.onmessage = (event) => {
  opQueue = opQueue.then(() => handleMessage(event)).catch(() => {});
};

async function handleMessage(event) {
  const { id, op, filename, buffer, rootDir, subDir, offset, truncate } = event.data || {};
  try {
    if (op === 'probe') {
      const dir = await getTargetDir(rootDir, subDir, true);
      const fh = await dir.getFileHandle('.probe-sync', { create: true });
      if (typeof fh.createSyncAccessHandle !== 'function') {
        throw new Error('createSyncAccessHandle yok');
      }
      const handle = await fh.createSyncAccessHandle();
      try {
        const sample = new Uint8Array([1, 2, 3, 4]);
        handle.truncate(0);
        handle.write(sample, { at: 0 });
        handle.flush();
      } finally {
        handle.close();
      }
      await dir.removeEntry('.probe-sync').catch(() => {});
      self.postMessage({ id, ok: true });
      return;
    }

    if (op === 'write') {
      const dir = await getTargetDir(rootDir, subDir, true);
      const fh = await dir.getFileHandle(filename, { create: true });
      const handle = await fh.createSyncAccessHandle();
      try {
        const data = new Uint8Array(buffer);
        handle.truncate(0);
        handle.write(data, { at: 0 });
        handle.flush();
        self.postMessage({ id, ok: true, bytes: data.byteLength });
      } finally {
        handle.close();
      }
      return;
    }

    if (op === 'writeChunk') {
      const dir = await getTargetDir(rootDir, subDir, true);
      const fh = await dir.getFileHandle(filename, { create: true });
      const handle = await fh.createSyncAccessHandle();
      try {
        const data = new Uint8Array(buffer);
        const at = Number.isFinite(offset) && offset >= 0 ? offset : 0;
        if (truncate) {
          handle.truncate(0);
        }
        handle.write(data, { at });
        handle.flush();
        self.postMessage({ id, ok: true, bytes: data.byteLength });
      } finally {
        handle.close();
      }
      return;
    }

    if (op === 'read') {
      const dir = await getTargetDir(rootDir, subDir, false);
      const fh = await dir.getFileHandle(filename, { create: false });
      const handle = await fh.createSyncAccessHandle();
      try {
        const size = handle.getSize();
        const out = new Uint8Array(size);
        handle.read(out, { at: 0 });
        self.postMessage({ id, ok: true, buffer: out.buffer }, [out.buffer]);
      } finally {
        handle.close();
      }
      return;
    }

    if (op === 'delete') {
      const dir = await getTargetDir(rootDir, subDir, false);
      await dir.removeEntry(filename).catch(() => {});
      self.postMessage({ id, ok: true });
      return;
    }

    throw new Error('Bilinmeyen worker işlemi: ' + op);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
