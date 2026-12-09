// Kalıcı Kütüphane ve Yerel Yedekleme mantığı (docs deposu + izole OPFS PDF + JSON yedek + eski DB içe aktarma)

import {
  saveDoc,
  getDoc,
  getAllDocs,
  deleteDoc,
  getAllStrokes,
  getAllStars,
  getAllSegments,
  countStrokesByDoc,
  countStarsByDoc,
  deleteStrokesByDoc,
  deleteStarsByDoc,
  mergeRecordsIfMissing,
  getMeta,
  setMeta,
  readLegacyDbSnapshot,
} from './db.js';
import { writePdfFile, readPdfFile, hasPdfFile, deletePdfFile } from './doc-store.js';

export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function generateDocId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function stripPdfExtension(filename) {
  return String(filename || '').replace(/\.pdf$/i, '') || String(filename || 'PDF');
}

export function makeLegacyPdfKey(fileName, sizeBytes) {
  return `pdf:${fileName}:${sizeBytes}`;
}

export function parseLegacyPdfKey(docId) {
  if (typeof docId !== 'string' || !docId.startsWith('pdf:')) return null;
  const lastColon = docId.lastIndexOf(':');
  if (lastColon <= 4) return null;
  const fileName = docId.slice(4, lastColon);
  const sizeBytes = Number(docId.slice(lastColon + 1));
  if (!fileName || !Number.isFinite(sizeBytes) || sizeBytes < 0) return null;
  return { fileName, sizeBytes };
}

export async function migrateLegacyBlankIfNeeded() {
  const already = await getMeta('blankMigratedV1').catch(() => false);
  if (already) return null;

  const existing = await getDoc('blank').catch(() => null);
  if (existing) {
    await setMeta('blankMigratedV1', true).catch(() => {});
    return existing;
  }

  const [blankPageCount, strokeCount, starCount] = await Promise.all([
    getMeta('blankPageCount').catch(() => null),
    countStrokesByDoc('blank').catch(() => 0),
    countStarsByDoc('blank').catch(() => 0),
  ]);

  const hasLegacy =
    (Number.isInteger(blankPageCount) && blankPageCount >= 1) ||
    strokeCount > 0 ||
    starCount > 0;

  let created = null;
  if (hasLegacy) {
    const now = Date.now();
    created = {
      id: 'blank',
      type: 'blank',
      name: 'Eski boş defter',
      pages: Number.isInteger(blankPageCount) && blankPageCount >= 1 ? blankPageCount : 1,
      sizeBytes: 0,
      createdAt: now,
      lastOpenedAt: now,
      lastPage: 1,
    };
    await saveDoc(created);
  }

  await setMeta('blankMigratedV1', true).catch(() => {});
  return created;
}

// Eski deneme veritabanından (tipnot_asama0_db) YALNIZ OKUMA içe aktarma:
// 'blank' ve 'pdf:<ad>:<boyut>' altındaki çizim + ⭐ kayıtlarını yeni kütüphaneye taşır.
export async function importFromLegacyDb() {
  const snap = await readLegacyDbSnapshot();
  if (!snap.exists) {
    return {
      exists: false,
      importedDocs: 0,
      importedStrokes: 0,
      importedStars: 0,
      skippedStrokes: 0,
      skippedStars: 0,
    };
  }

  const legacyStrokes = Array.isArray(snap.strokes) ? snap.strokes : [];
  const legacyStars = Array.isArray(snap.stars) ? snap.stars : [];
  const blankPageCount =
    Number.isInteger(snap.blankPageCount) && snap.blankPageCount >= 1 ? snap.blankPageCount : null;

  if (legacyStrokes.length === 0 && legacyStars.length === 0 && !blankPageCount) {
    return {
      exists: true,
      importedDocs: 0,
      importedStrokes: 0,
      importedStars: 0,
      skippedStrokes: 0,
      skippedStars: 0,
    };
  }

  const existingDocs = await getAllDocs().catch(() => []);
  const docsById = new Map(existingDocs.map((d) => [d.id, d]));

  // Eski docId -> max sayfa ve kayıt grupları
  const docIds = new Set();
  const maxPageByDoc = new Map();
  const notePage = (docId, page) => {
    if (!docId) return;
    docIds.add(docId);
    const p = Number.isInteger(page) && page >= 1 ? page : 1;
    maxPageByDoc.set(docId, Math.max(maxPageByDoc.get(docId) || 1, p));
  };

  for (const s of legacyStrokes) notePage(s && s.docId, s && s.page);
  for (const st of legacyStars) notePage(st && st.docId, st && st.page);
  if (blankPageCount) {
    docIds.add('blank');
    maxPageByDoc.set('blank', Math.max(maxPageByDoc.get('blank') || 1, blankPageCount));
  }

  const now = Date.now();
  const targetDocIdMap = new Map(); // legacyDocId -> targetDocId
  let importedDocs = 0;

  for (const legacyId of docIds) {
    if (legacyId === 'blank') {
      targetDocIdMap.set('blank', 'blank');
      if (!docsById.has('blank')) {
        const doc = {
          id: 'blank',
          type: 'blank',
          name: 'Eski boş defter',
          pages: maxPageByDoc.get('blank') || 1,
          sizeBytes: 0,
          createdAt: now,
          lastOpenedAt: now,
          lastPage: 1,
        };
        await saveDoc(doc);
        docsById.set(doc.id, doc);
        importedDocs += 1;
      }
      continue;
    }

    const parsed = parseLegacyPdfKey(legacyId);
    if (parsed) {
      // Kütüphanede zaten aynı id veya aynı ad+boyut PDF varsa onun docId'sine aktar
      let matched = docsById.get(legacyId) || null;
      if (!matched) {
        matched = findMatchingPdfDoc(Array.from(docsById.values()), {
          name: parsed.fileName,
          size: parsed.sizeBytes,
        });
      }
      if (matched) {
        targetDocIdMap.set(legacyId, matched.id);
      } else {
        // Eski pdf:<ad>:<boyut> anahtarını devralarak belge kaydı aç
        const doc = {
          id: legacyId,
          type: 'pdf',
          name: stripPdfExtension(parsed.fileName),
          fileName: parsed.fileName,
          pages: maxPageByDoc.get(legacyId) || 1,
          sizeBytes: parsed.sizeBytes,
          createdAt: now,
          lastOpenedAt: now,
          lastPage: 1,
        };
        await saveDoc(doc);
        docsById.set(doc.id, doc);
        targetDocIdMap.set(legacyId, doc.id);
        importedDocs += 1;
      }
      continue;
    }

    // Tanınmayan başka docId varsa olduğu gibi boş defter kaydı aç
    targetDocIdMap.set(legacyId, legacyId);
    if (!docsById.has(legacyId)) {
      const doc = {
        id: legacyId,
        type: 'blank',
        name: `Eski not (${legacyId})`,
        pages: maxPageByDoc.get(legacyId) || 1,
        sizeBytes: 0,
        createdAt: now,
        lastOpenedAt: now,
        lastPage: 1,
      };
      await saveDoc(doc);
      docsById.set(doc.id, doc);
      importedDocs += 1;
    }
  }

  const mappedStrokes = legacyStrokes.map((s) => {
    const targetId = targetDocIdMap.get(s.docId) || s.docId;
    return targetId === s.docId ? s : { ...s, docId: targetId };
  });
  const mappedStars = legacyStars.map((st) => {
    const targetId = targetDocIdMap.get(st.docId) || st.docId;
    return targetId === st.docId ? st : { ...st, docId: targetId };
  });

  const [strokesRes, starsRes] = await Promise.all([
    mergeRecordsIfMissing('strokes', 'id', mappedStrokes),
    mergeRecordsIfMissing('stars', 'id', mappedStars),
  ]);

  return {
    exists: true,
    importedDocs,
    importedStrokes: strokesRes.added,
    importedStars: starsRes.added,
    skippedStrokes: strokesRes.skipped,
    skippedStars: starsRes.skipped,
  };
}

export async function createBlankDoc(name = null) {
  const docs = await getAllDocs().catch(() => []);
  const blankCount = docs.filter((d) => d.type === 'blank').length;
  const now = Date.now();
  const doc = {
    id: generateDocId(),
    type: 'blank',
    name: name && name.trim() ? name.trim() : `Boş Defter ${blankCount + 1}`,
    pages: 1,
    sizeBytes: 0,
    createdAt: now,
    lastOpenedAt: now,
    lastPage: 1,
  };
  await saveDoc(doc);
  return doc;
}

export function findMatchingPdfDoc(docs, file) {
  if (!file || !Array.isArray(docs)) return null;
  const baseName = stripPdfExtension(file.name);
  const legacyKey = makeLegacyPdfKey(file.name, file.size);
  return (
    docs.find(
      (d) =>
        d.type === 'pdf' &&
        (d.id === legacyKey ||
          (d.sizeBytes === file.size &&
            (d.fileName === file.name || d.name === file.name || d.name === baseName)))
    ) || null
  );
}

export async function registerOrReusePdfDoc(file) {
  const docs = await getAllDocs().catch(() => []);
  const existing = findMatchingPdfDoc(docs, file);
  const now = Date.now();

  if (existing) {
    let opfsOk = await hasPdfFile(existing.id);
    let opfsError = null;
    if (!opfsOk) {
      try {
        await writePdfFile(existing.id, file);
        opfsOk = true;
      } catch (err) {
        opfsError = err && err.message ? err.message : String(err);
      }
    }
    const updated = {
      ...existing,
      fileName: existing.fileName || file.name,
      lastOpenedAt: now,
      ephemeral: !opfsOk,
      ephemeralReason: !opfsOk ? opfsError || 'OPFS yazma hatası' : null,
    };
    await saveDoc(updated);
    return { doc: updated, reused: true, opfsOk, opfsError };
  }

  // Yeni belge eklenirken mevcut DB'de eski pdf:<ad>:<boyut> anahtarıyla çizim/yıldız varsa aynı id'yi devral
  const legacyKey = makeLegacyPdfKey(file.name, file.size || 0);
  const [legacyStrokeCount, legacyStarCount] = await Promise.all([
    countStrokesByDoc(legacyKey).catch(() => 0),
    countStarsByDoc(legacyKey).catch(() => 0),
  ]);
  const adoptedLegacyKey = legacyStrokeCount > 0 || legacyStarCount > 0;

  const doc = {
    id: adoptedLegacyKey ? legacyKey : generateDocId(),
    type: 'pdf',
    name: stripPdfExtension(file.name),
    fileName: file.name,
    pages: 1,
    sizeBytes: file.size || 0,
    createdAt: now,
    lastOpenedAt: now,
    lastPage: 1,
    ephemeral: false,
    ephemeralReason: null,
  };

  let opfsOk = false;
  let opfsError = null;
  try {
    await writePdfFile(doc.id, file);
    opfsOk = true;
  } catch (err) {
    opfsError = err && err.message ? err.message : String(err);
    doc.ephemeral = true;
    doc.ephemeralReason = opfsError || 'OPFS yazma hatası';
  }

  await saveDoc(doc);
  return { doc, reused: false, adoptedLegacyKey, opfsOk, opfsError };
}

export async function relinkPdfToDoc(docId, file) {
  const doc = await getDoc(docId);
  if (!doc) throw new Error('Belge kaydı bulunamadı');
  await writePdfFile(doc.id, file);
  const updated = {
    ...doc,
    sizeBytes: file.size || doc.sizeBytes || 0,
    fileName: file.name,
    lastOpenedAt: Date.now(),
    ephemeral: false,
    ephemeralReason: null,
  };
  await saveDoc(updated);
  return updated;
}

export async function renameLibraryDoc(docId, newName) {
  const trimmed = String(newName || '').trim();
  if (!trimmed) return null;
  const doc = await getDoc(docId);
  if (!doc) return null;
  const updated = { ...doc, name: trimmed };
  await saveDoc(updated);
  return updated;
}

export async function removeDocCascade(docId) {
  const doc = await getDoc(docId).catch(() => null);
  await Promise.all([
    deleteStrokesByDoc(docId).catch(() => {}),
    deleteStarsByDoc(docId).catch(() => {}),
    doc && doc.type === 'pdf' ? deletePdfFile(docId).catch(() => {}) : Promise.resolve(),
  ]);
  await deleteDoc(docId);
  return true;
}

export async function readDocPdfFromOpfs(doc) {
  if (!doc || doc.type !== 'pdf') return null;
  return readPdfFile(doc.id, doc.fileName || `${doc.name}.pdf`);
}

export async function checkMissingPdfIds(docs) {
  const missing = new Set();
  const pdfDocs = (docs || []).filter((d) => d.type === 'pdf');
  await Promise.all(
    pdfDocs.map(async (d) => {
      const exists = await hasPdfFile(d.id);
      if (!exists) missing.add(d.id);
    })
  );
  return missing;
}

export async function buildBackupPayload() {
  const [docs, strokes, stars, segments] = await Promise.all([
    getAllDocs(),
    getAllStrokes(),
    getAllStars(),
    getAllSegments(),
  ]);
  const now = Date.now();
  const pdfFiles = docs
    .filter((d) => d.type === 'pdf')
    .map((d) => ({
      id: d.id,
      name: d.name,
      fileName: d.fileName || `${d.name}.pdf`,
      sizeBytes: d.sizeBytes || 0,
    }));

  await setMeta('lastBackupAt', now).catch(() => {});

  return {
    schema: 'tipnot-backup-v1',
    exportedAt: new Date(now).toISOString(),
    exportedAtMs: now,
    docs,
    pdfFiles,
    strokes,
    stars,
    segments,
  };
}

export async function restoreBackupPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Geçersiz yedek dosyası');
  }
  const hasAny =
    Array.isArray(payload.docs) ||
    Array.isArray(payload.strokes) ||
    Array.isArray(payload.stars) ||
    Array.isArray(payload.segments);
  if (!hasAny) {
    throw new Error('Yedek dosyasında tanınan veri yok');
  }

  const [docsRes, strokesRes, starsRes, segmentsRes] = await Promise.all([
    mergeRecordsIfMissing('docs', 'id', payload.docs || []),
    mergeRecordsIfMissing('strokes', 'id', payload.strokes || []),
    mergeRecordsIfMissing('stars', 'id', payload.stars || []),
    mergeRecordsIfMissing('segments', 'dosya', payload.segments || []),
  ]);

  return {
    docs: docsRes,
    strokes: strokesRes,
    stars: starsRes,
    segments: segmentsRes,
  };
}
