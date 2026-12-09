// IndexedDB katmanı: çizgiler, ⭐ işaretleri, bölüm haritası ve yedek ses dosyaları

import { DB_NAME, DB_VERSION, LEGACY_DB_NAME } from './storage-config.js';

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

      if (!db.objectStoreNames.contains('docs')) {
        const st = db.createObjectStore('docs', { keyPath: 'id' });
        st.createIndex('byLastOpened', 'lastOpenedAt', { unique: false });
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
      reject(new Error('Veritabanı engellendi: başka sekme açık, kapatıp yenile'));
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

// --- Belgeler (Kütüphane) ---
export function saveDoc(doc) {
  return runTx('docs', 'readwrite', (store) => store.put(doc));
}

export function getDoc(id) {
  return runTx('docs', 'readonly', (store) => store.get(id));
}

export function getAllDocs() {
  return runTx('docs', 'readonly', (store) => store.getAll()).then((list) =>
    (list || []).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))
  );
}

export function deleteDoc(id) {
  return runTx('docs', 'readwrite', (store) => store.delete(id));
}

export function getAllStrokes() {
  return runTx('strokes', 'readonly', (store) => store.getAll()).then((list) => list || []);
}

export function countStrokesByDoc(docId) {
  return runTx('strokes', 'readonly', (store) => store.index('byDoc').count(docId));
}

export function countStarsByDoc(docId) {
  return runTx('stars', 'readonly', (store) => store.index('byDoc').count(docId));
}

function deleteByDocIndex(storeName, docId, retried = false) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction(storeName, 'readwrite');
        } catch (err) {
          if (!retried && err && err.name === 'InvalidStateError') {
            dbPromise = null;
            resolve(deleteByDocIndex(storeName, docId, true));
            return;
          }
          reject(err);
          return;
        }
        const store = tx.objectStore(storeName);
        const idx = store.index('byDoc');
        const req = idx.openKeyCursor(docId);
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error(`IDB hata (${storeName})`));
        tx.onabort = () => reject(tx.error || new Error(`IDB iptal (${storeName})`));
      })
  );
}

export function deleteStrokesByDoc(docId) {
  return deleteByDocIndex('strokes', docId);
}

export function deleteStarsByDoc(docId) {
  return deleteByDocIndex('stars', docId);
}

export function getStrokesByDoc(docId) {
  return runTx('strokes', 'readonly', (store) => store.index('byDoc').getAll(docId)).then(
    (list) => list || []
  );
}

export function getStarsByDoc(docId) {
  return runTx('stars', 'readonly', (store) => store.index('byDoc').getAll(docId)).then(
    (list) => list || []
  );
}

export function mergeRecordsIfMissing(storeName, keyField, records, retried = false) {
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) return Promise.resolve({ added: 0, skipped: 0 });
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction(storeName, 'readwrite');
        } catch (err) {
          if (!retried && err && err.name === 'InvalidStateError') {
            dbPromise = null;
            resolve(mergeRecordsIfMissing(storeName, keyField, records, true));
            return;
          }
          reject(err);
          return;
        }
        const store = tx.objectStore(storeName);
        let added = 0;
        let skipped = 0;
        for (const rec of list) {
          if (!rec || rec[keyField] == null) continue;
          const getReq = store.get(rec[keyField]);
          getReq.onsuccess = () => {
            if (getReq.result) {
              skipped += 1;
            } else {
              store.put(rec);
              added += 1;
            }
          };
        }
        tx.oncomplete = () => resolve({ added, skipped });
        tx.onerror = () => reject(tx.error || new Error(`IDB hata (${storeName})`));
        tx.onabort = () => reject(tx.error || new Error(`IDB iptal (${storeName})`));
      })
  );
}

// Eski deneme veritabanını (tipnot_asama0_db) YALNIZ OKUMA açar; asla yazmaz/yükseltmez/oluşturmaz.
export async function readLegacyDbSnapshot() {
  if (!hasIndexedDB()) {
    return { exists: false, strokes: [], stars: [], blankPageCount: null };
  }

  if (typeof indexedDB.databases === 'function') {
    try {
      const dbs = await indexedDB.databases();
      if (Array.isArray(dbs) && !dbs.some((d) => d && d.name === LEGACY_DB_NAME)) {
        return { exists: false, strokes: [], stars: [], blankPageCount: null };
      }
    } catch (_) {
      // databases() desteklenmiyorsa/hata verirse aşağıda yükseltmesiz açmayı dene
    }
  }

  return new Promise((resolve, reject) => {
    let abortedNewDb = false;
    const req = indexedDB.open(LEGACY_DB_NAME);

    req.onupgradeneeded = (ev) => {
      // Veritabanı daha önce hiç yoktu; oluşturmamak için yükseltmeyi iptal et
      abortedNewDb = true;
      try {
        ev.target.transaction.abort();
      } catch (_) {}
    };

    req.onblocked = () => {
      reject(new Error('Eski veritabanı engellendi: başka sekme açık, kapatıp yenile'));
    };

    req.onerror = () => {
      if (abortedNewDb) {
        resolve({ exists: false, strokes: [], stars: [], blankPageCount: null });
        return;
      }
      reject(req.error || new Error('Eski veritabanı okunamadı'));
    };

    req.onsuccess = () => {
      const legacyDb = req.result;
      const storeNames = [];
      for (const name of ['strokes', 'stars', 'meta']) {
        if (legacyDb.objectStoreNames.contains(name)) storeNames.push(name);
      }
      if (storeNames.length === 0) {
        try {
          legacyDb.close();
        } catch (_) {}
        resolve({ exists: false, strokes: [], stars: [], blankPageCount: null });
        return;
      }

      try {
        const tx = legacyDb.transaction(storeNames, 'readonly');
        const out = { exists: true, strokes: [], stars: [], blankPageCount: null };

        if (storeNames.includes('strokes')) {
          const r = tx.objectStore('strokes').getAll();
          r.onsuccess = () => {
            out.strokes = r.result || [];
          };
        }
        if (storeNames.includes('stars')) {
          const r = tx.objectStore('stars').getAll();
          r.onsuccess = () => {
            out.stars = r.result || [];
          };
        }
        if (storeNames.includes('meta')) {
          const r = tx.objectStore('meta').get('blankPageCount');
          r.onsuccess = () => {
            out.blankPageCount = r.result ? r.result.value : null;
          };
        }

        tx.oncomplete = () => {
          try {
            legacyDb.close();
          } catch (_) {}
          resolve(out);
        };
        tx.onerror = () => {
          try {
            legacyDb.close();
          } catch (_) {}
          reject(tx.error || new Error('Eski veritabanı okuma hatası'));
        };
        tx.onabort = () => {
          try {
            legacyDb.close();
          } catch (_) {}
          reject(tx.error || new Error('Eski veritabanı okuma iptal edildi'));
        };
      } catch (err) {
        try {
          legacyDb.close();
        } catch (_) {}
        reject(err);
      }
    };
  });
}
