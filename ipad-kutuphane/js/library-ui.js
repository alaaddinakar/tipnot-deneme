// Kütüphane ve Yedekleme Arayüzü — app.js'e ince kancalarla bağlanır

import { saveDoc, getDoc, getAllDocs, getMeta, setMeta } from './db.js';
import {
  SEVEN_DAYS_MS,
  migrateLegacyBlankIfNeeded,
  importFromLegacyDb,
  createBlankDoc,
  registerOrReusePdfDoc,
  relinkPdfToDoc,
  renameLibraryDoc,
  removeDocCascade,
  readDocPdfFromOpfs,
  checkMissingPdfIds,
  buildBackupPayload,
  restoreBackupPayload,
} from './library.js';
import { checkStoragePersist } from './metrics.js';

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateShortTR(epochMs) {
  if (!epochMs) return '—';
  try {
    return new Date(epochMs).toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (_) {
    return String(epochMs);
  }
}

export async function shareOrDownloadJsonFile(data, filename, shareTitle, showToast) {
  const file = new File([JSON.stringify(data, null, 2)], filename, {
    type: 'application/json',
  });

  if (
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ title: shareTitle, files: [file] });
      return true;
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  if (showToast) showToast(`İndirildi: ${filename}`);
  return true;
}

export function createLibraryUI(deps) {
  const {
    viewer,
    recorder,
    metrics,
    showToast,
    setPill,
    closeAllPopovers,
    getPdfOpenMode,
    getStars,
    reloadStars,
    setDocTabTitle,
  } = deps;

  const $ = (id) => document.getElementById(id);

  const el = {
    btnLibrary: $('btnLibrary'),
    badgeEphemeralDoc: $('badgeEphemeralDoc'),
    btnBackupExport: $('btnBackupExport'),
    inputBackupFile: $('inputBackupFile'),
    badgePersist: $('badgePersist'),

    libraryScreen: $('libraryScreen'),
    btnLibBack: $('btnLibBack'),
    btnLibNewBlank: $('btnLibNewBlank'),
    inputLibPdfFile: $('inputLibPdfFile'),
    btnLibImportLegacy: $('btnLibImportLegacy'),
    btnLibBackupExport: $('btnLibBackupExport'),
    inputLibBackupFile: $('inputLibBackupFile'),
    lblLastBackup: $('lblLastBackup'),
    lblLibPersist: $('lblLibPersist'),
    libraryList: $('libraryList'),
    inputRelinkPdf: $('inputRelinkPdf'),
  };

  let activeDoc = null;
  let libraryDocs = [];
  let missingPdfIds = new Set();
  const ephemeralFiles = new Map(); // docId -> File (yalnız bu oturumda bellekten açılanlar)
  let relinkingDocId = null;
  let pageSaveTimer = null;
  let pendingPageSave = false;
  let persistRequested = false;

  function updateEphemeralBanner(doc) {
    if (!el.badgeEphemeralDoc) return;
    if (doc && doc.ephemeral) {
      el.badgeEphemeralDoc.textContent = 'GEÇİCİ — kayıtlı değil';
      el.badgeEphemeralDoc.title = doc.ephemeralReason
        ? `PDF diske kaydedilemedi: ${doc.ephemeralReason}`
        : 'PDF diske kaydedilemedi (geçici oturum)';
      el.badgeEphemeralDoc.classList.remove('hidden');
    } else {
      el.badgeEphemeralDoc.classList.add('hidden');
    }
  }

  function updatePersistBadges(info) {
    let text = 'Depolama: —';
    let kind = '';
    if (!info || !info.supported) {
      text = 'Depolama: değil';
      kind = 'pill-warn';
    } else if (info.persisted === true) {
      text = 'Depolama: kalıcı';
      kind = 'pill-ok';
    } else if (info.persisted === false) {
      text = 'Depolama: değil';
      kind = 'pill-warn';
    }
    if (el.badgePersist) setPill(el.badgePersist, text, kind);
    if (el.lblLibPersist) setPill(el.lblLibPersist, text, kind);
  }

  async function requestStoragePersistOnce() {
    if (persistRequested) return;
    persistRequested = true;
    const info = await checkStoragePersist().catch(() => ({ supported: false, persisted: false }));
    metrics.storagePersist = info;
    updatePersistBadges(info);
  }

  function flushSaveActiveDocPage() {
    if (pageSaveTimer) {
      clearTimeout(pageSaveTimer);
      pageSaveTimer = null;
    }
    if (pendingPageSave && activeDoc) {
      pendingPageSave = false;
      saveDoc({ ...activeDoc }).catch(() => {});
    }
  }

  function scheduleSaveActiveDocPage(curPage) {
    if (!activeDoc || activeDoc.id !== viewer.docId) return;
    activeDoc.lastPage = curPage;
    activeDoc.lastOpenedAt = Date.now();
    pendingPageSave = true;
    if (pageSaveTimer) clearTimeout(pageSaveTimer);
    pageSaveTimer = setTimeout(() => {
      pageSaveTimer = null;
      if (pendingPageSave && activeDoc) {
        pendingPageSave = false;
        saveDoc({ ...activeDoc }).catch(() => {});
      }
    }, 400);
  }

  function onBlankPageCountChange(docId, newPages) {
    if (activeDoc && activeDoc.id === docId && activeDoc.type === 'blank') {
      activeDoc.pages = newPages;
      activeDoc.lastOpenedAt = Date.now();
      saveDoc({ ...activeDoc }).catch(() => {});
    }
  }

  async function updateLastBackupLabel() {
    if (!el.lblLastBackup) return;
    const lastBackupAt = await getMeta('lastBackupAt').catch(() => null);
    if (!lastBackupAt) {
      setPill(el.lblLastBackup, 'Son yedek: Henüz yok', 'pill-warn');
      return;
    }
    const stale = Date.now() - lastBackupAt > SEVEN_DAYS_MS;
    setPill(
      el.lblLastBackup,
      `Son yedek: ${formatDateShortTR(lastBackupAt)}`,
      stale ? 'pill-warn' : 'pill-ok'
    );
  }

  function closeLibrary() {
    if (el.libraryScreen) el.libraryScreen.classList.add('hidden');
  }

  async function openLibrary() {
    flushSaveActiveDocPage();
    closeAllPopovers();
    libraryDocs = await getAllDocs().catch(() => []);
    missingPdfIds = await checkMissingPdfIds(libraryDocs);
    if (el.btnLibBack) el.btnLibBack.classList.toggle('hidden', !activeDoc);
    await updateLastBackupLabel();
    renderLibraryList();
    if (el.libraryScreen) el.libraryScreen.classList.remove('hidden');
  }

  function renderLibraryList() {
    if (!el.libraryList) return;
    el.libraryList.innerHTML = '';

    if (!libraryDocs || libraryDocs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      empty.textContent =
        'Kütüphane boş. Yukarıdan "Yeni boş defter" oluşturun, "PDF ekle" ile belge ekleyin veya "Eski denemeden içe aktar" ile önceki notları taşıyın.';
      el.libraryList.appendChild(empty);
      return;
    }

    for (const doc of libraryDocs) {
      const isMissingPdf = doc.type === 'pdf' && missingPdfIds.has(doc.id);
      const isEphemeral = Boolean(doc.ephemeral);
      const hasSessionFile = ephemeralFiles.has(doc.id);

      const card = document.createElement('article');
      card.className =
        'doc-card' +
        (activeDoc && activeDoc.id === doc.id ? ' active-doc' : '') +
        (isEphemeral ? ' doc-card-ephemeral' : '');
      card.tabIndex = 0;

      const top = document.createElement('div');
      top.className = 'doc-card-top';

      const nameEl = document.createElement('div');
      nameEl.className = 'doc-card-name';
      nameEl.textContent = doc.name;

      const typeBadge = document.createElement('span');
      typeBadge.className = 'doc-type-badge' + (doc.type === 'blank' ? ' type-blank' : '');
      typeBadge.textContent = doc.type === 'pdf' ? 'PDF' : 'Boş defter';

      top.append(nameEl, typeBadge);

      const meta = document.createElement('div');
      meta.className = 'doc-card-meta';
      const line1 = document.createElement('span');
      line1.textContent = `${doc.pages || 1} sayfa • Son sayfa: ${doc.lastPage || 1}${
        doc.type === 'pdf' && doc.sizeBytes ? ` • ${formatBytes(doc.sizeBytes)}` : ''
      }`;
      const line2 = document.createElement('span');
      line2.textContent = `Son açılış: ${formatDateShortTR(doc.lastOpenedAt)}`;
      meta.append(line1, line2);

      card.append(top, meta);

      if (isEphemeral) {
        const ephemBtn = document.createElement('button');
        ephemBtn.type = 'button';
        ephemBtn.className = 'doc-ephemeral-badge';
        ephemBtn.textContent = 'GEÇİCİ — kayıtlı değil (yeniden ekle)';
        if (doc.ephemeralReason) {
          ephemBtn.title = `Disk yazma hatası: ${doc.ephemeralReason}`;
        }
        ephemBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          relinkingDocId = doc.id;
          el.inputRelinkPdf.value = '';
          el.inputRelinkPdf.click();
        });
        card.appendChild(ephemBtn);
      } else if (isMissingPdf) {
        const missingBtn = document.createElement('button');
        missingBtn.type = 'button';
        missingBtn.className = 'doc-missing-badge';
        missingBtn.textContent = 'PDF dosyası yok — yeniden ekle';
        missingBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          relinkingDocId = doc.id;
          el.inputRelinkPdf.value = '';
          el.inputRelinkPdf.click();
        });
        card.appendChild(missingBtn);
      }

      const actions = document.createElement('div');
      actions.className = 'doc-card-actions';

      const btnRename = document.createElement('button');
      btnRename.type = 'button';
      btnRename.className = 'btn';
      btnRename.textContent = 'Yeniden adlandır';
      btnRename.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const next = prompt('Yeni belge adı:', doc.name);
        if (!next || !next.trim() || next.trim() === doc.name) return;
        const updated = await renameLibraryDoc(doc.id, next);
        if (updated && activeDoc && activeDoc.id === updated.id) {
          activeDoc = updated;
          viewer.docTitle = updated.name;
          setDocTabTitle(updated.name);
        }
        await openLibrary();
      });

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'btn btn-danger-outline';
      btnDelete.textContent = 'Sil';
      btnDelete.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (
          !confirm(
            `"${doc.name}" silinsin mi? Bu belgeye ait çizimler, ⭐ işaretleri ve PDF kopyası silinir (ses kayıtlarına dokunulmaz).`
          )
        ) {
          return;
        }
        await removeDocCascade(doc.id);
        ephemeralFiles.delete(doc.id);
        await reloadStars();
        if (activeDoc && activeDoc.id === doc.id) {
          activeDoc = null;
          pendingPageSave = false;
          if (pageSaveTimer) {
            clearTimeout(pageSaveTimer);
            pageSaveTimer = null;
          }
          viewer._destroyPdfDoc();
          setDocTabTitle('Belge yok');
          updateEphemeralBanner(null);
          await setMeta('lastActiveDocId', null).catch(() => {});
        }
        showToast(`Silindi: ${doc.name}`);
        await openLibrary();
      });

      actions.append(btnRename, btnDelete);
      card.appendChild(actions);

      card.addEventListener('click', async () => {
        if (isMissingPdf && !hasSessionFile) {
          relinkingDocId = doc.id;
          el.inputRelinkPdf.value = '';
          el.inputRelinkPdf.click();
          return;
        }
        await openDocByRecord(doc, hasSessionFile ? ephemeralFiles.get(doc.id) : null);
      });

      el.libraryList.appendChild(card);
    }
  }

  async function openDocByRecord(doc, fallbackFile = null, targetPage = null) {
    if (!doc) return false;
    flushSaveActiveDocPage();

    if (doc.type === 'blank') {
      const updated = {
        ...doc,
        lastOpenedAt: Date.now(),
        lastPage: targetPage || doc.lastPage || 1,
      };
      await saveDoc(updated).catch(() => {});
      await setMeta('lastActiveDocId', updated.id).catch(() => {});
      activeDoc = updated;
      updateEphemeralBanner(updated);
      await viewer.initBlankMode(updated);
      viewer.setStarsList(getStars());
      closeLibrary();
      return true;
    }

    const file = fallbackFile || ephemeralFiles.get(doc.id) || (await readDocPdfFromOpfs(doc));
    if (!file) {
      showToast('PDF dosyası diskte yok — kütüphaneden yeniden ekleyin', 3200);
      await openLibrary();
      return false;
    }

    const mode = getPdfOpenMode();
    const initialPage = targetPage || doc.lastPage || 1;
    const res = await viewer.openPdfFile(file, mode, {
      docId: doc.id,
      docTitle: doc.name,
      initialPage,
      noBlankFallback: true,
    });
    if (!res) return false;

    const updated = {
      ...doc,
      pages: res.numPages || viewer.numPages,
      lastOpenedAt: Date.now(),
      lastPage: viewer.currentPage,
    };
    await saveDoc(updated).catch(() => {});
    await setMeta('lastActiveDocId', updated.id).catch(() => {});
    activeDoc = updated;
    updateEphemeralBanner(updated);
    viewer.setStarsList(getStars());
    closeLibrary();
    return true;
  }

  async function openDocById(docId, targetPage = null) {
    if (!docId) return false;
    if (activeDoc && activeDoc.id === docId && viewer.docId === docId) {
      if (targetPage) await viewer.jumpToPage(targetPage);
      closeLibrary();
      return true;
    }
    const doc = await getDoc(docId).catch(() => null);
    if (!doc) {
      showToast('Bu ⭐ işaretinin belgesi kütüphanede bulunamadı', 2800);
      return false;
    }
    return openDocByRecord(doc, null, targetPage);
  }

  async function handlePdfFileSelection(file) {
    if (!file) return;
    const { doc, reused, opfsOk, opfsError } = await registerOrReusePdfDoc(file);
    if (!opfsOk) {
      ephemeralFiles.set(doc.id, file);
      showToast(
        `GEÇİCİ — kayıtlı değil: PDF diske yazılamadı (${opfsError || 'OPFS hatası'})`,
        4800
      );
    } else {
      ephemeralFiles.delete(doc.id);
      if (reused) {
        showToast(`Mevcut kayıt açılıyor: ${doc.name}`, 2000);
      }
    }
    await openDocByRecord(doc, file);
  }

  async function handleCreateNewBlankDoc() {
    const doc = await createBlankDoc();
    await openDocByRecord(doc);
    showToast(`Yeni defter oluşturuldu: ${doc.name}`);
  }

  async function handleExportBackup() {
    closeAllPopovers();
    try {
      const payload = await buildBackupPayload();
      const dateStr = new Date(payload.exportedAtMs).toISOString().slice(0, 10);
      const filename = `tipnot-yedek-${dateStr}.json`;
      await shareOrDownloadJsonFile(payload, filename, 'TipNot Yedeği', showToast);
      await updateLastBackupLabel();
    } catch (err) {
      showToast('Yedek oluşturulamadı: ' + (err && err.message ? err.message : String(err)));
    }
  }

  async function handleRestoreBackupFile(file) {
    closeAllPopovers();
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const res = await restoreBackupPayload(data);
      await reloadStars();
      await recorder.init().catch(() => {});
      if (activeDoc) {
        await viewer.updateVisiblePages();
      }
      showToast(
        `Yedek yüklendi: +${res.docs.added} belge, +${res.strokes.added} çizgi, +${res.stars.added} ⭐`,
        3600
      );
      await openLibrary();
    } catch (err) {
      showToast('Yedek yüklenemedi: ' + (err && err.message ? err.message : String(err)), 3600);
    }
  }

  async function handleImportLegacy() {
    try {
      const res = await importFromLegacyDb();
      if (!res.exists) {
        showToast('Eski deneme verisi (tipnot_asama0_db) bulunamadı', 3200);
        return;
      }
      if (res.importedDocs === 0 && res.importedStrokes === 0 && res.importedStars === 0) {
        showToast('Eski denemeden aktarılacak yeni veri yok', 2800);
        return;
      }
      await reloadStars();
      showToast(
        `Eski denemeden içe aktarıldı: +${res.importedDocs} belge, +${res.importedStrokes} çizgi, +${res.importedStars} ⭐`,
        4200
      );
      await openLibrary();
    } catch (err) {
      showToast('İçe aktarma hatası: ' + (err && err.message ? err.message : String(err)), 4200);
    }
  }

  function bindEvents() {
    if (el.btnLibrary) {
      el.btnLibrary.addEventListener('click', () => openLibrary());
    }
    if (el.btnLibBack) {
      el.btnLibBack.addEventListener('click', () => {
        if (activeDoc) closeLibrary();
      });
    }
    if (el.btnLibNewBlank) {
      el.btnLibNewBlank.addEventListener('click', () => handleCreateNewBlankDoc());
    }
    if (el.inputLibPdfFile) {
      el.inputLibPdfFile.addEventListener('change', async () => {
        const file = el.inputLibPdfFile.files && el.inputLibPdfFile.files[0];
        el.inputLibPdfFile.value = '';
        if (!file) return;
        await handlePdfFileSelection(file);
      });
    }
    if (el.btnLibImportLegacy) {
      el.btnLibImportLegacy.addEventListener('click', () => handleImportLegacy());
    }
    if (el.inputRelinkPdf) {
      el.inputRelinkPdf.addEventListener('change', async () => {
        const file = el.inputRelinkPdf.files && el.inputRelinkPdf.files[0];
        const targetId = relinkingDocId;
        relinkingDocId = null;
        el.inputRelinkPdf.value = '';
        if (!file || !targetId) return;
        try {
          const updated = await relinkPdfToDoc(targetId, file);
          ephemeralFiles.delete(targetId);
          showToast(`PDF yeniden bağlandı: ${updated.name}`);
          await openDocByRecord(updated, file);
        } catch (err) {
          showToast('PDF bağlanamadı: ' + (err && err.message ? err.message : String(err)), 4200);
        }
      });
    }

    if (el.btnBackupExport) {
      el.btnBackupExport.addEventListener('click', () => handleExportBackup());
    }
    if (el.btnLibBackupExport) {
      el.btnLibBackupExport.addEventListener('click', () => handleExportBackup());
    }
    if (el.inputBackupFile) {
      el.inputBackupFile.addEventListener('change', async () => {
        const file = el.inputBackupFile.files && el.inputBackupFile.files[0];
        el.inputBackupFile.value = '';
        await handleRestoreBackupFile(file);
      });
    }
    if (el.inputLibBackupFile) {
      el.inputLibBackupFile.addEventListener('change', async () => {
        const file = el.inputLibBackupFile.files && el.inputLibBackupFile.files[0];
        el.inputLibBackupFile.value = '';
        await handleRestoreBackupFile(file);
      });
    }

    // İlk kullanıcı dokunuşunda storage.persist() iste
    const onFirstGesture = () => {
      document.removeEventListener('pointerdown', onFirstGesture, true);
      document.removeEventListener('keydown', onFirstGesture, true);
      requestStoragePersistOnce();
    };
    document.addEventListener('pointerdown', onFirstGesture, { capture: true });
    document.addEventListener('keydown', onFirstGesture, { capture: true });

    // Sayfa kapatılırken veya arka plana geçerken bekleyen lastPage kaydını yaz
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushSaveActiveDocPage();
    });
    window.addEventListener('pagehide', flushSaveActiveDocPage);
  }

  async function bootInit() {
    await migrateLegacyBlankIfNeeded().catch(() => null);
    libraryDocs = await getAllDocs().catch(() => []);
    const lastId = await getMeta('lastActiveDocId').catch(() => null);
    const lastDoc = libraryDocs.find((d) => d.id === lastId) || libraryDocs[0] || null;

    if (lastDoc) {
      const opened = await openDocByRecord(lastDoc);
      if (!opened) {
        await openLibrary();
      }
    } else {
      await openLibrary();
    }
  }

  bindEvents();

  return {
    bootInit,
    openLibrary,
    closeLibrary,
    openDocById,
    openDocByRecord,
    handlePdfFileSelection,
    handleCreateNewBlankDoc,
    scheduleSaveActiveDocPage,
    onBlankPageCountChange,
    updatePersistBadges,
    getActiveDoc: () => activeDoc,
  };
}
