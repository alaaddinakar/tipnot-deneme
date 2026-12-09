// Aşama 1 (k1) depolama izolasyon sabitleri — ana uygulama (tipnot_asama0_db) ile çakışmaz.

export const DB_NAME = 'tipnot_asama1_db';
export const DB_VERSION = 2;

// Eski deneme veritabanı (YALNIZ OKUMA içe aktarma için; asla yazma/yükseltme yapılmaz)
export const LEGACY_DB_NAME = 'tipnot_asama0_db';

// Origin geneli paylaşılan OPFS içinde k1'e özel kök klasör
export const OPFS_ROOT_DIR = 'tipnot_k1';
export const OPFS_DOCS_SUBDIR = 'docs';
export const OPFS_AUDIO_SUBDIR = 'tipnot-audio';

// PDF OPFS yazma parça boyutu (4 MB — 200+ MB PDF'lerde bellek taşmasını önler)
export const PDF_CHUNK_BYTES = 4 * 1024 * 1024;
