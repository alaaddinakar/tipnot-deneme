// IndexedDB katmanı: çizgiler, ⭐ işaretleri, bölüm haritası ve yedek ses dosyaları

const DB_NAME = 'tipnot_asama0_db';
const DB_VERSION = 1;

let dbPromise = null;

export function hasIndexedDB() {
  return typeof indexedDB !== 'undefined';
}

export function openDB() {
  if (!hasIndexedDB()) {
    return Promise.reject(new Error('IndexedDB yok'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;

      if (!db.objectStoreNames.contains('strokes')) {
        const st = db.createObjectStore('strokes', { keyPath: 'id' });
        st.createIndex('byDocPage', ['docId', 'page'], { unique: false });
        st.createIndex('byDoc', 'docId', { unique: false });
      }

      if (!db.objectStoreNames.contains('stars')) {
        const st = db.createObjectStore('stars', { keyPath: 'id' });
        st.createIndex('byDoc', 'docId', { unique: false });
        st.createIndex('byDocPage', ['docId', 'page'], { unique: false });
      }

      if (!db.objectStoreNames.contains('segments')) {
        const st = db.createObjectStore('segments', { keyPath: 'dosya' });
        st.createIndex('byKayit', 'kayitId', { unique: false });
        st.createIndex('byStart', 'baslangicEpochMs', { unique: false });
      }

      if (!db.objectStoreNames.contains('audioBlobs')) {
        db.createObjectStore('audioBlobs', { keyPath: 'dosya' });
      }

      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        try {
          db.close();
        } catch (_) {}
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('IndexedDB açılamadı'));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB engellendi'));
    };
  });

  return dbPromise;
}

function runTx(storeName, mode, fn, retried = false) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction(storeName, mode);
        } catch (err) {
          if (!retried && err && err.name === 'InvalidStateError') {
            dbPromise = null;
            resolve(runTx(storeName, mode, fn, true));
            return;
          }
          reject(err);
          return;
        }
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = fn(store, tx);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
        tx.onerror = () => reject(tx.error || new Error(`IDB hata (${storeName})`));
        tx.onabort = () => reject(tx.error || new Error(`IDB iptal (${storeName})`));
      })
  );
}

// --- Çizgiler ---
export function saveStroke(stroke) {
  return runTx('strokes', 'readwrite', (store) => store.put(stroke));
}

export function deleteStroke(id) {
  return runTx('strokes', 'readwrite', (store) => store.delete(id));
}

export function getStrokesByPage(docId, page) {
  return runTx('strokes', 'readonly', (store) => {
    const idx = store.index('byDocPage');
    return idx.getAll([docId, page]);
  });
}

export function clearStrokesByPage(docId, page, retried = false) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction('strokes', 'readwrite');
        } catch (err) {
          if (!retried && err && err.name === 'InvalidStateError') {
            dbPromise = null;
            resolve(clearStrokesByPage(docId, page, true));
            return;
          }
          reject(err);
          return;
        }
        const idx = tx.objectStore('strokes').index('byDocPage');
        const req = idx.openKeyCursor([docId, page]);
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            tx.objectStore('strokes').delete(cursor.primaryKey);
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('IDB hata (strokes)'));
        tx.onabort = () => reject(tx.error || new Error('IDB iptal (strokes)'));
      })
  );
}

export function countAllStrokes() {
  return runTx('strokes', 'readonly', (store) => store.count());
}

// --- ⭐ İşaretleri ---
export function saveStar(star) {
  return runTx('stars', 'readwrite', (store) => store.put(star));
}

export function deleteStar(id) {
  return runTx('stars', 'readwrite', (store) => store.delete(id));
}

export function getAllStars() {
  return runTx('stars', 'readonly', (store) => store.getAll()).then((list) =>
    (list || []).sort((a, b) => a.epochMs - b.epochMs)
  );
}

// --- Bölüm haritası (segments) ---
export function saveSegmentMeta(seg) {
  return runTx('segments', 'readwrite', (store) => store.put(seg));
}

export function deleteSegmentMeta(dosya) {
  return runTx('segments', 'readwrite', (store) => store.delete(dosya));
}

export function getAllSegments() {
  return runTx('segments', 'readonly', (store) => store.getAll()).then((list) =>
    (list || []).sort((a, b) => a.baslangicEpochMs - b.baslangicEpochMs)
  );
}

// --- Yedek ses blob deposu (OPFS yoksa) ---
export function putAudioBlob(dosya, blob, mimeType) {
  return runTx('audioBlobs', 'readwrite', (store) =>
    store.put({
      dosya,
      blob,
      mimeType: mimeType || blob.type || 'audio/mp4',
      bytes: blob.size,
      savedAt: Date.now(),
    })
  );
}

export function getAudioBlob(dosya) {
  return runTx('audioBlobs', 'readonly', (store) => store.get(dosya));
}

export function deleteAudioBlob(dosya) {
  return runTx('audioBlobs', 'readwrite', (store) => store.delete(dosya));
}

// --- Meta ---
export function setMeta(key, value) {
  return runTx('meta', 'readwrite', (store) => store.put({ key, value }));
}

export function getMeta(key) {
  return runTx('meta', 'readonly', (store) => store.get(key)).then((rec) => (rec ? rec.value : null));
}
