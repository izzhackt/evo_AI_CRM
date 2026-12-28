/**
 * PORT-9d: подготовка managed-хранения фото вузов (docs/PLAN_CHANGES.md).
 *
 * Три режима по идиоме scripts/maintenance/configure-university-template-storage.mjs —
 * офлайн-план по умолчанию, явные --check/--apply:
 *   (без аргументов | --plan)  офлайн: полнота метаданных и деление записей
 *                              библиотеки на eligible/ineligible по лицензии
 *                              (открытая лицензия или official_media_owner_accepted,
 *                              см. src/lib/university-photo-rights.ts);
 *   --check                    сеть, строго read-only: скачивает eligible-
 *                              оригиналы, проверяет 200 + image/* + размер,
 *                              считает sha256 и пишет манифест
 *                              scripts/portal/university-photos-manifest.json
 *                              (исходник больше 16,8 Мп хранится уменьшенной
 *                              копией, см. RENDER_MAX_SOURCE_PIXELS);
 *   --check --only=<k1,k2>     то же только для названных ключей: остальные
 *                              записи манифеста остаются байт-в-байт (запись
 *                              библиотеки сменилась, весь каталог заново не
 *                              качается и migrated не сбрасывается);
 *   --apply                    координатор: создаёт отсутствующий public-read
 *                              bucket через Storage API, пере-скачивает и
 *                              сверяет байты с манифестом, загружает их и
 *                              после readback ставит migrated=true.
 *
 * Креды — ТОЛЬКО из окружения и только для --apply:
 *   NEXT_PUBLIC_SUPABASE_URL            ровно https://supabase.evoadmissions.com
 *                                       (self-hosted)
 *   EVO_PLATFORM_SUPABASE_SECRET_KEY    sb_secret_* или service-role JWT
 * (контракт getPlatformSupabaseBackendConfig). Отсутствие/чужой проект —
 * отказ до какой-либо сети; plan и check работают без кредов вовсе.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { getPlatformSupabaseBackendConfig } from "../../src/lib/server/platform-supabase-backend-config.ts";
import { jwtRefAcceptable, matchSupabaseTarget, SELFHOSTED_SUPABASE_ORIGIN } from "../lib/evo-supabase-target.mjs";
import {
  agencyMediaAllowed,
  isOfficialMediaLicense,
  onOfficialSite,
  OWNER_FILE_PREFIX,
  ownerFileName,
  PHOTO_RIGHTS_AGENCY_MEDIA,
  PHOTO_RIGHTS_OFFICIAL_MEDIA,
  PHOTO_RIGHTS_OPEN_LICENSE,
} from "../../src/lib/university-photo-rights.ts";

const ORIGIN = SELFHOSTED_SUPABASE_ORIGIN;
export const UNIVERSITY_PHOTO_BUCKET = Object.freeze({
  id: "portal-university-photos", name: "portal-university-photos",
  public: true, file_size_limit: 20 * 1024 * 1024,
  allowed_mime_types: Object.freeze(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"]) });
export const UNIVERSITY_PHOTO_MANIFEST_SCHEMA = "evo-university-photos-manifest/v1";
export const UNIVERSITY_PHOTO_MANIFEST_FILE = "scripts/portal/university-photos-manifest.json";
/** Точные строки лицензий библиотеки, разрешающие копирование байтов к нам.
 * Неизвестная строка — ineligible по умолчанию (право не заявлено). */
export const REDISTRIBUTABLE_LICENSES = Object.freeze([
  "CC BY 2.0", "CC BY 3.0", "CC BY 3.0 pl", "CC BY 4.0",
  "CC BY-SA 2.0", "CC BY-SA 2.5", "CC BY-SA 3.0", "CC BY-SA 3.0 pl", "CC BY-SA 4.0",
  "CC0", "FAL", "Public domain", "Public domain (PD-self)", "Public domain (author release)",
]);
const EXTENSION_BY_TYPE = Object.freeze({ "image/avif": "avif", "image/gif": "gif", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });
// A hard cap per download. Some university servers are very slow from here (Hebei: about 5 KB/s), so one minute is too short.
const MIN_BYTES = 1024, MAX_BYTES = UNIVERSITY_PHOTO_BUCKET.file_size_limit, DOWNLOAD_TIMEOUT_MS = 180_000;
const LIBRARY_URL = new URL("../../src/lib/university-photo-library.json", import.meta.url);
const MANIFEST_URL = new URL("./university-photos-manifest.json", import.meta.url);
const LIBRARY_FIELDS = Object.freeze(["path", "author", "title", "caption", "sourceUrl", "license", "licenseUrl"]);
const STUDY_COUNTRIES_URL = new URL("../../src/lib/study-countries.json", import.meta.url);
const REVIEWED_BUNDLES = Object.freeze(["china", "malaysia", "europe", "turkey", "international", "other"]);

export const AGENCY_MEDIA_ACCEPTED_ON = "2026-12-07";
export const AGENCY_MEDIA_TAKEDOWN = "removed within 24 hours on request of the rights holder";
/** Папка файлов владельца (в Git не лежит): `EVO_OWNER_PHOTO_DIR` или папка присланных 07.12.2026 рядом с проектом. */
export const OWNER_PHOTO_DIR_DEFAULT = fileURLToPath(new URL("../../data/private/china-2026-12-07-photos/img/", import.meta.url));
export const ownerPhotoDir = (environment = process.env) => environment.EVO_OWNER_PHOTO_DIR || OWNER_PHOTO_DIR_DEFAULT;
const OWNER_FILE_SITES = Object.freeze(["studyinchina", "eduprchina"]);
class MigrationError extends Error { constructor(code) { super(code); this.code = code; } }
const fail = code => { throw new MigrationError(code); };
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

/**
 * Уменьшенные копии (srcset) делает imgproxy self-hosted Supabase, а он отказывает исходнику больше 16,8 млн пикселей
 * (IMGPROXY_MAX_SRC_RESOLUTION=16.8): у такого фото ломаются все уменьшенные копии, и рамка качает весь оригинал
 * (срез C8, 20.11.2026: десять официальных фото вузов Китая на 17–45 Мп, до 18,7 МБ). Такой исходник хранится
 * одной уменьшенной копией: длинная сторона не больше 4096 px, JPEG. `sha256`/`bytes` записи манифеста относятся
 * к хранимой копии, `derivedFrom` хранит sha256, размер и тип самого исходника. Исходник, который sharp не читает,
 * хранится байт-в-байт, как раньше.
 */
export const RENDER_MAX_SOURCE_PIXELS = 16_800_000;
export const DERIVED_MAX_SIDE = 4096;
async function storedCopy(source) {
  if (source.contentType === "image/gif") return { bytes: source.bytes, contentType: source.contentType, derivedFrom: null };
  let width = 0, height = 0;
  try { ({ width = 0, height = 0 } = await sharp(source.bytes).metadata()); } catch { /* not decodable: stored as is */ }
  if (!(width * height > RENDER_MAX_SOURCE_PIXELS)) return { bytes: source.bytes, contentType: source.contentType, derivedFrom: null };
  try {
    const bytes = await sharp(source.bytes).rotate()
      .resize({ width: DERIVED_MAX_SIDE, height: DERIVED_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    return { bytes, contentType: "image/jpeg",
      derivedFrom: { sha256: sha256(source.bytes), bytes: source.bytes.byteLength, contentType: source.contentType, width, height } };
  } catch { return { failure: "reduced_copy_failed" }; }
}

export function readUniversityPhotoLibrary() {
  const library = JSON.parse(readFileSync(LIBRARY_URL, "utf8"));
  if (library === null || typeof library !== "object" || Array.isArray(library)) fail("library_invalid");
  return library;
}
/** Полнота метаданных записи: непустые строки, https-ссылки, ключ по конвенции. */
export function libraryEntryProblems(key, entry) {
  const problems = [];
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(key)) problems.push("key_format");
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return [...problems, "entry_shape"];
  for (const field of LIBRARY_FIELDS) {
    const value = entry[field];
    if (typeof value !== "string" || value.trim().length === 0) problems.push(`${field}_missing`);
    else if (field === "path" && value.startsWith(OWNER_FILE_PREFIX)) {
      if (ownerFileName(value) === null) problems.push("path_owner_file_name");
    } else if (["path", "sourceUrl", "licenseUrl"].includes(field) && !value.startsWith("https://")) problems.push(`${field}_not_https`);
  }
  const owner = entry.ownerFile, isOwnerPath = typeof entry.path === "string" && entry.path.startsWith(OWNER_FILE_PREFIX);
  if (isOwnerPath !== (owner !== undefined)) problems.push("owner_file_mismatch");
  else if (owner !== undefined && (owner === null || typeof owner !== "object" || !/^[0-9a-f]{64}$/u.test(owner.sha256 ?? "")
    || !OWNER_FILE_SITES.includes(owner.site) || (owner.note !== undefined && typeof owner.note !== "string"))) problems.push("owner_file_invalid");
  return problems;
}
export const licenseAllowsRedistribution = license => REDISTRIBUTABLE_LICENSES.includes(license);

/**
 * Официальные сайты вузов каталога студента: photoKey -> websiteUrl из
 * проверенных карточек шести стран (src/lib/study-countries.json).
 */
export function readStudentCatalogSites() {
  const codes = JSON.parse(readFileSync(STUDY_COUNTRIES_URL, "utf8")).countries.map(country => country.code);
  const sites = new Map();
  for (const bundle of REVIEWED_BUNDLES) {
    const url = new URL(`../../src/lib/server/university-catalog-reviewed-${bundle}.json`, import.meta.url);
    for (const { content } of JSON.parse(readFileSync(url, "utf8"))) {
      if (!codes.includes(content.country) || typeof content.photoKey !== "string") continue;
      sites.set(content.photoKey, [...(sites.get(content.photoKey) ?? []), content.websiteUrl]);
    }
  }
  return sites;
}

/**
 * Основание копирования байтов: открытая лицензия, либо официальные медиа
 * вуза каталога студента (точная строка лицензии и страница источника на
 * домене официального сайта каждой карточки с этим фото), либо узкая категория
 * агентских медиа (явный список карточек и домен агентства на каждую, решение
 * владельца 07.12.2026, src/lib/university-photo-rights.ts); иначе null.
 */
export function universityPhotoRights(key, record, sites) {
  // Файл владельца разрешён только в агентской категории и только для её карточек: ни открытая лицензия, ни официальные медиа его не пропускают.
  if (record.ownerFile !== undefined || String(record.path).startsWith(OWNER_FILE_PREFIX)) return agencyMediaAllowed(key, record) ? PHOTO_RIGHTS_AGENCY_MEDIA : null;
  if (licenseAllowsRedistribution(record.license)) return PHOTO_RIGHTS_OPEN_LICENSE;
  if (agencyMediaAllowed(key, record)) return PHOTO_RIGHTS_AGENCY_MEDIA;
  const websites = sites.get(key) ?? [];
  return isOfficialMediaLicense(record.license) && websites.length > 0
    && websites.every(website => typeof website === "string" && onOfficialSite(record.sourceUrl, website))
    ? PHOTO_RIGHTS_OFFICIAL_MEDIA
    : null;
}

export function planUniversityPhotoMigration(library, sites = readStudentCatalogSites()) {
  const keys = Object.keys(library).sort();
  const invalid = [], eligible = [], ineligible = [], officialMedia = [], agencyMedia = [];
  for (const key of keys) {
    const problems = libraryEntryProblems(key, library[key]);
    if (problems.length > 0) { invalid.push({ key, problems }); continue; }
    const rights = universityPhotoRights(key, library[key], sites);
    (rights === null ? ineligible : eligible).push(key);
    if (rights === PHOTO_RIGHTS_OFFICIAL_MEDIA) officialMedia.push(key);
    if (rights === PHOTO_RIGHTS_AGENCY_MEDIA) agencyMedia.push(key);
  }
  return { schema: "evo-university-photos-plan/v1", bucket: UNIVERSITY_PHOTO_BUCKET.id, projectRef: "selfhosted",
    totals: { entries: keys.length, eligible: eligible.length, officialMedia: officialMedia.length, agencyMedia: agencyMedia.length, ineligible: ineligible.length, invalid: invalid.length },
    eligible, officialMedia, agencyMedia, ineligible: ineligible.map(key => ({ key, license: library[key].license })), invalid };
}

const PHOTO_USER_AGENT = "evo-crm-university-photo-migration/1.0 (PORT-9d; contact: EVO admissions engineering)";
/**
 * Some university sites hand an image only to a visitor who comes from the page that shows it. When the first answer is
 * 401, 403 or 404 and the page address is known, the download is asked once more as a browser would ask: with that page as
 * the referrer. Any other answer keeps the single plain request, so sources that already work are fetched exactly as before.
 */
async function downloadPhoto(url, fetchImpl, pageUrl = null) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), DOWNLOAD_TIMEOUT_MS);
  const request = referer => fetchImpl(url, { redirect: "follow", cache: "no-store", signal: stop.signal,
    headers: { accept: "image/*", "user-agent": PHOTO_USER_AGENT, ...(referer ? { referer } : {}) } });
  try {
    let response = await request(null);
    if ([401, 403, 404].includes(response.status) && pageUrl) { void response.body?.cancel().catch(() => {}); response = await request(pageUrl); }
    if (response.status !== 200) { void response.body?.cancel().catch(() => {}); return { failure: `http_${response.status}` }; }
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!Object.hasOwn(EXTENSION_BY_TYPE, contentType)) { void response.body?.cancel().catch(() => {}); return { failure: `unsupported_content_type:${contentType || "missing"}` }; }
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_BYTES) { void response.body?.cancel().catch(() => {}); return { failure: `size_over_limit:${declared}` }; }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength < MIN_BYTES) return { failure: `size_below_minimum:${bytes.byteLength}` };
    if (bytes.byteLength > MAX_BYTES) return { failure: `size_over_limit:${bytes.byteLength}` };
    return { bytes, contentType, finalUrl: response.url && response.url !== url ? response.url : null };
  } catch (error) {
    return { failure: stop.signal.aborted ? "timeout" : `network_error:${error?.name ?? "unknown"}` };
  } finally { clearTimeout(timer); stop.abort(); }
}

const OWNER_FILE_TYPES = Object.freeze({ jpeg: "image/jpeg", png: "image/png", webp: "image/webp" });
/**
 * Файл владельца: байты берутся с диска и сверяются с sha256 из библиотеки. Нет файла или другой sha256 - отказ с
 * причиной (никогда тихий пропуск). `readOwnerFile(name)` возвращает Buffer или null; по умолчанию читает ownerPhotoDir().
 */
export async function loadOwnerFile(record, readOwnerFile) {
  const name = ownerFileName(record.path);
  if (name === null) return { failure: "owner_file_name_invalid" };
  let bytes = null;
  try { bytes = readOwnerFile(name); } catch { bytes = null; }
  if (!bytes || bytes.byteLength === 0) return { failure: "owner_file_missing" };
  if (sha256(bytes) !== record.ownerFile.sha256) return { failure: "owner_file_sha_mismatch" };
  if (bytes.byteLength < MIN_BYTES) return { failure: `size_below_minimum:${bytes.byteLength}` };
  if (bytes.byteLength > MAX_BYTES) return { failure: `size_over_limit:${bytes.byteLength}` };
  let format = null;
  try { ({ format = null } = await sharp(bytes).metadata()); } catch { /* not an image */ }
  if (!Object.hasOwn(OWNER_FILE_TYPES, format ?? "")) return { failure: `unsupported_content_type:${format ?? "unreadable"}` };
  return { bytes, contentType: OWNER_FILE_TYPES[format], finalUrl: null };
}
const defaultReadOwnerFile = environment => name => { try { return readFileSync(join(ownerPhotoDir(environment), name)); } catch { return null; } };

function readExistingManifest() {
  let raw;
  try { raw = readFileSync(MANIFEST_URL, "utf8"); } catch { return null; }
  try {
    const manifest = JSON.parse(raw);
    return manifest?.schema === UNIVERSITY_PHOTO_MANIFEST_SCHEMA && manifest.entries && typeof manifest.entries === "object" ? manifest : null;
  } catch { return null; }
}
function manifestTotals(entries) {
  const values = Object.values(entries);
  return { entries: values.length,
    verified: values.filter(entry => entry.status === "verified").length,
    ineligible: values.filter(entry => entry.status === "ineligible").length,
    failed: values.filter(entry => entry.status === "failed").length,
    migrated: values.filter(entry => entry.migrated === true).length };
}
const baseManifestEntry = (record, rights) => ({ sourceUrl: record.path, finalUrl: null, pageUrl: record.sourceUrl,
  license: record.license, licenseUrl: record.licenseUrl, attribution: record.author, rights,
  sha256: null, bytes: null, contentType: null, objectPath: null, status: "failed", reason: null, migrated: false });

/** Запись манифеста повторяет библиотеку (атрибуция переживает миграцию). */
function manifestMatchesLibrary(entry, record, rights) {
  return entry?.sourceUrl === record.path && entry.pageUrl === record.sourceUrl && entry.license === record.license
    && entry.licenseUrl === record.licenseUrl && entry.attribution === record.author && entry.rights === rights
    && (record.ownerFile === undefined || entry.ownerFile?.sha256 === record.ownerFile.sha256);
}

/**
 * Имя объекта в бакете. Обычно `<ключ>.<расширение>`. Если у ключа уже лежит другое фото и запись библиотеки сменила адрес,
 * новое фото получает своё имя `<ключ>-<12 знаков sha256>.<расширение>`: бакет ничего не перезаписывает, ключ в карточке
 * вуза остаётся прежним, а уже выпущенное приложение показывает прежний файл. Без смены адреса имя прежнее: тогда изменились
 * байты самого источника, и это расхождение (source_drifted_since_migration), а не замена.
 */
function objectPathFor(key, record, entry, before) {
  const extension = EXTENSION_BY_TYPE[entry.contentType];
  const named = `${key}-${entry.sha256.slice(0, 12)}.${extension}`;
  // Ещё не загружено: первое фото ключа или замена, которую проверяют повторно.
  if (before?.migrated !== true) return before?.objectPath?.startsWith(`${key}-`) ? named : `${key}.${extension}`;
  const replaced = before.sourceUrl !== undefined && before.sourceUrl !== record.path;
  return replaced ? named : before.objectPath ?? `${key}.${extension}`;
}

export async function checkUniversityPhotoMigration({ library, sites, fetchImpl = fetch, previous = null, concurrency = 4, only = null, readOwnerFile = defaultReadOwnerFile(process.env) } = {}) {
  const plan = planUniversityPhotoMigration(library, sites);
  if (plan.totals.invalid > 0) return { exitCode: 1, report: { ...plan, status: "library_invalid" }, manifest: null };
  const entries = {};
  let selected = null;
  if (only !== null) {
    // Частичная проверка: остальные записи берутся из прежнего манифеста как
    // есть и обязаны совпадать с библиотекой, иначе нужна полная --check.
    selected = new Set(only);
    const unknown = [...selected].filter((key) => !Object.hasOwn(library, key));
    if (previous?.schema !== UNIVERSITY_PHOTO_MANIFEST_SCHEMA || !previous.entries || unknown.length > 0 || selected.size === 0) {
      return { exitCode: 1, report: { schema: "evo-university-photos-check/v1", status: "only_invalid", unknown }, manifest: null };
    }
    const officialKeys = new Set(plan.officialMedia), agencyKeys = new Set(plan.agencyMedia);
    const rightsOf = (key) => !plan.eligible.includes(key) ? null
      : officialKeys.has(key) ? PHOTO_RIGHTS_OFFICIAL_MEDIA : agencyKeys.has(key) ? PHOTO_RIGHTS_AGENCY_MEDIA : PHOTO_RIGHTS_OPEN_LICENSE;
    const stale = Object.keys(library).filter((key) => !selected.has(key) && !manifestMatchesLibrary(previous.entries[key], library[key], rightsOf(key)));
    if (stale.length > 0) {
      return { exitCode: 1, report: { schema: "evo-university-photos-check/v1", status: "manifest_stale_run_full_check", stale }, manifest: null };
    }
    for (const key of Object.keys(library)) if (!selected.has(key)) entries[key] = previous.entries[key];
  }
  for (const { key } of plan.ineligible) {
    if (selected !== null && !selected.has(key)) continue;
    entries[key] = { ...baseManifestEntry(library[key], null), status: "ineligible", reason: "license_not_redistributable" };
  }
  const queue = plan.eligible.filter((key) => selected === null || selected.has(key));
  const official = new Set(plan.officialMedia), agency = new Set(plan.agencyMedia), ownerFailures = [];
  const worker = async () => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const record = library[key];
      const result = record.ownerFile ? await loadOwnerFile(record, readOwnerFile) : await downloadPhoto(record.path, fetchImpl, record.sourceUrl);
      if (record.ownerFile && result.failure) ownerFailures.push({ key, reason: result.failure });
      const entry = baseManifestEntry(record, official.has(key) ? PHOTO_RIGHTS_OFFICIAL_MEDIA
        : agency.has(key) ? PHOTO_RIGHTS_AGENCY_MEDIA : PHOTO_RIGHTS_OPEN_LICENSE);
      // Агентские медиа: решение владельца 07.12.2026, вуз - сама карточка (ключ записи), снятие по запросу правообладателя.
      if (agency.has(key)) Object.assign(entry, { acceptedOn: AGENCY_MEDIA_ACCEPTED_ON, takedown: AGENCY_MEDIA_TAKEDOWN });
      // Файл владельца: источник - присланный файл (имя и sha256), а не адрес; пометка и примечание остаются в данных, на экран не идут.
      if (record.ownerFile) {
        entry.ownerFile = { sha256: record.ownerFile.sha256 };
        entry.provenance = `прислал владелец 07.12.2026, сайт агентства ${record.ownerFile.site}`;
        if (record.ownerFile.note) entry.note = record.ownerFile.note;
      }
      const stored = result.failure ? result : await storedCopy(result);
      if (stored.failure) { entry.reason = stored.failure; }
      else {
        entry.status = "verified"; entry.finalUrl = result.finalUrl;
        entry.sha256 = sha256(stored.bytes); entry.bytes = stored.bytes.byteLength;
        entry.contentType = stored.contentType; entry.objectPath = objectPathFor(key, record, entry, previous?.entries?.[key]);
        if (stored.derivedFrom !== null) entry.derivedFrom = stored.derivedFrom;
        const before = previous?.entries?.[key];
        if (before?.migrated === true) {
          // A reduced copy is judged by its source: another sharp build may encode other bytes from the same source.
          const unchanged = before.objectPath === entry.objectPath && (stored.derivedFrom === null
            ? before.sha256 === entry.sha256 : before.derivedFrom?.sha256 === stored.derivedFrom.sha256);
          if (unchanged) {
            entry.migrated = true;
            if (stored.derivedFrom !== null) { entry.sha256 = before.sha256; entry.bytes = before.bytes; }
          } else entry.reason = "source_drifted_since_migration";
        }
      }
      entries[key] = entry;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, worker));
  // Файл владельца, которого нет или у которого другой sha256, - ошибка всей проверки: манифест не пишется.
  if (ownerFailures.length > 0) {
    return { exitCode: 1, report: { schema: "evo-university-photos-check/v1", status: "owner_file_failed", ownerFailures: ownerFailures.sort((a, b) => a.key.localeCompare(b.key)) }, manifest: null };
  }
  const sorted = Object.fromEntries(Object.keys(entries).sort().map(key => [key, entries[key]]));
  const manifest = { schema: UNIVERSITY_PHOTO_MANIFEST_SCHEMA, generatedAt: new Date().toISOString(),
    projectRef: "selfhosted", bucket: UNIVERSITY_PHOTO_BUCKET.id, source: "src/lib/university-photo-library.json",
    totals: manifestTotals(sorted), entries: sorted };
  return { exitCode: 0, report: { schema: "evo-university-photos-check/v1", status: "manifest_written", manifestFile: UNIVERSITY_PHOTO_MANIFEST_FILE, totals: manifest.totals,
    failed: Object.entries(sorted).filter(([, entry]) => entry.status === "failed").map(([key, entry]) => ({ key, reason: entry.reason })) }, manifest };
}

function settingsMatch(value) {
  return value?.id === UNIVERSITY_PHOTO_BUCKET.id && value.name === UNIVERSITY_PHOTO_BUCKET.name && value.public === true
    && value.file_size_limit === UNIVERSITY_PHOTO_BUCKET.file_size_limit && [undefined, "STANDARD"].includes(value.type)
    && Array.isArray(value.allowed_mime_types) && value.allowed_mime_types.length === UNIVERSITY_PHOTO_BUCKET.allowed_mime_types.length
    && [...value.allowed_mime_types].sort().every((mime, index) => mime === UNIVERSITY_PHOTO_BUCKET.allowed_mime_types[index]);
}
async function bucketRequest(origin, method, path, headers, fetchImpl) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10_000);
  try {
    const response = await fetchImpl(`${origin}/storage/v1/bucket${path}`, { method, headers, redirect: "error", cache: "no-store", signal: stop.signal,
      ...(method === "POST" ? { body: JSON.stringify(UNIVERSITY_PHOTO_BUCKET) } : {}) });
    if (response.status === 401 || response.status === 403) { void response.body?.cancel().catch(() => {}); fail("credentials_rejected"); }
    if (!/^application\/json(?:\s*;|$)/iu.test(response.headers.get("content-type") ?? "")) { void response.body?.cancel().catch(() => {}); fail("response_invalid"); }
    let body; try { body = JSON.parse(Buffer.from(await response.arrayBuffer()).toString("utf8")); } catch { fail("response_invalid"); }
    return { status: response.status, body };
  } finally { clearTimeout(timer); stop.abort(); }
}
/** Создание строго по идиоме configure-university-template-storage.mjs:
 * существующий bucket с иными настройками — конфликт, никогда не перезапись. */
async function ensureBucket(origin, headers, fetchImpl, report) {
  const read = () => bucketRequest(origin, "GET", `/${UNIVERSITY_PHOTO_BUCKET.id}`, headers, fetchImpl);
  const current = await read();
  if (current.status === 200) { if (!settingsMatch(current.body)) fail("bucket_settings_conflict"); report.bucketStatus = "ready"; return; }
  const legacyMissing = current.status === 400 && current.body?.statusCode === "404"
    && current.body.code === "NoSuchBucket" && current.body.error === "Bucket not found"
    && current.body.message === "Bucket not found" && Object.keys(current.body).length === 4;
  if (!legacyMissing && (current.status !== 404 || current.body?.code !== "NoSuchBucket")) fail("bucket_read_failed");
  report.mutationAttempted = true;
  const created = await bucketRequest(origin, "POST", "", headers, fetchImpl);
  if (created.status === 409) fail("bucket_create_conflict");
  if (![200, 201].includes(created.status) || created.body?.name !== UNIVERSITY_PHOTO_BUCKET.name) fail("bucket_create_outcome_unknown");
  const after = await read();
  if (after.status !== 200 || !settingsMatch(after.body)) fail("bucket_readback_failed");
  report.bucketStatus = "created_and_verified";
}
export const universityPhotoPublicUrl = (objectPath, origin = ORIGIN) =>
  `${origin}/storage/v1/object/public/${UNIVERSITY_PHOTO_BUCKET.id}/${objectPath.split("/").map(encodeURIComponent).join("/")}`;

async function uploadVerifiedEntry(origin, key, entry, headers, fetchImpl, readOwnerFile) {
  // Файл владельца читается с диска и сверяется с sha256 из манифеста; нет файла или другой sha256 - ошибка, не пропуск.
  const source = entry.ownerFile
    ? await loadOwnerFile({ path: entry.sourceUrl, ownerFile: entry.ownerFile }, readOwnerFile)
    : await downloadPhoto(entry.sourceUrl, fetchImpl, entry.pageUrl);
  if (source.failure) return entry.ownerFile ? source.failure : `redownload_failed:${source.failure}`;
  // The bytes to store are what --check recorded: the source itself, or its reduced copy (derivedFrom).
  const stored = await storedCopy(source);
  if (stored.failure) return `redownload_failed:${stored.failure}`;
  // A reduced copy is also bound to its source: a source that changed only in metadata can give the same copy, and
  // derivedFrom would then name a source that is gone (the next --check would mark the photo drifted).
  const recordedSource = entry.derivedFrom?.sha256 ?? null;
  if (sha256(stored.bytes) !== entry.sha256 || stored.contentType !== entry.contentType
    || (stored.derivedFrom?.sha256 ?? null) !== recordedSource) return "content_drifted";
  const readback = async () => {
    const result = await downloadPhoto(universityPhotoPublicUrl(entry.objectPath, origin), fetchImpl);
    return !result.failure && sha256(result.bytes) === entry.sha256 ? null : "readback_mismatch";
  };
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${origin}/storage/v1/object/${UNIVERSITY_PHOTO_BUCKET.id}/${entry.objectPath}`, {
      method: "POST", redirect: "error", cache: "no-store", signal: stop.signal, body: stored.bytes,
      headers: { ...headers, "content-type": entry.contentType, "x-upsert": "false", "cache-control": "max-age=604800" } });
    void response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403) fail("credentials_rejected");
    // 409/400 Duplicate: объект уже есть — принимаем только байт-идентичный.
    if ([200, 201].includes(response.status) || [400, 409].includes(response.status)) {
      const mismatch = await readback();
      if (mismatch && [200, 201].includes(response.status)) return "readback_mismatch";
      return mismatch ? "upload_rejected_or_object_conflict" : null;
    }
    return `upload_http_${response.status}`;
  } catch (error) {
    if (error instanceof MigrationError) throw error;
    return stop.signal.aborted ? "upload_timeout" : "upload_network_error";
  } finally { clearTimeout(timer); stop.abort(); }
}

export async function applyUniversityPhotoMigration({ environment = process.env, fetchImpl = fetch, manifest, readOwnerFile = defaultReadOwnerFile(environment) } = {}) {
  const report = { schema: "evo-university-photos-apply/v1", status: "failed", bucketStatus: "unknown", mutationAttempted: false,
    uploaded: [], alreadyMigrated: [], failures: [] };
  if (manifest?.schema !== UNIVERSITY_PHOTO_MANIFEST_SCHEMA || manifest.entries === null || typeof manifest.entries !== "object") {
    return { exitCode: 1, report: { ...report, status: "manifest_missing_run_check_first" }, manifest: null };
  }
  try {
    let config; try { config = getPlatformSupabaseBackendConfig(environment); } catch { fail("configuration_invalid"); }
    // Exactly the self-hosted stack.
    const target = matchSupabaseTarget(config.supabaseUrl);
    if (target === null) fail("project_mismatch");
    const key = config.supabaseSecretKey, headers = { apikey: key, accept: "application/json" };
    if (!key.startsWith("sb_secret_")) {
      // Self-hosted keys carry no `ref` claim: the check is skipped there (see jwtRefAcceptable).
      try { if (!jwtRefAcceptable(JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).ref)) fail("credential_invalid"); }
      catch (error) { fail(error instanceof MigrationError ? error.code : "credential_invalid"); }
      headers.Authorization = `Bearer ${key}`;
    }
    await ensureBucket(target.origin, { ...headers, "content-type": "application/json" }, fetchImpl, report);
    const entries = { ...manifest.entries };
    for (const [photoKey, entry] of Object.entries(entries)) {
      if (entry.status !== "verified") continue;
      if (entry.migrated === true) { report.alreadyMigrated.push(photoKey); continue; }
      const failure = await uploadVerifiedEntry(target.origin, photoKey, entry, headers, fetchImpl, readOwnerFile);
      if (failure === null) { entries[photoKey] = { ...entry, migrated: true, reason: null }; report.uploaded.push(photoKey); }
      else {
        // Нет файла владельца или другой sha256: ошибка в отчёте и код выхода 1, запись манифеста остаётся как есть (положите файл и повторите).
        if (!failure.startsWith("owner_file_")) entries[photoKey] = { ...entry, status: "failed", migrated: false, reason: failure };
        report.failures.push({ key: photoKey, reason: failure });
      }
    }
    const next = { ...manifest, generatedAt: new Date().toISOString(), totals: manifestTotals(entries), entries };
    report.status = report.failures.length === 0 ? "applied" : "applied_with_failures";
    return { exitCode: report.failures.length === 0 ? 0 : 1, report: { ...report, totals: next.totals }, manifest: next };
  } catch (error) {
    return { exitCode: 1, report: { ...report, status: error instanceof MigrationError ? error.code : "request_failed" }, manifest: null };
  }
}

export async function runUniversityPhotoMigrationCli(argv, options = {}) {
  const write = options.write ?? (value => process.stdout.write(value));
  if (argv.length === 1 && argv[0] === "--help") {
    write("Usage: node --conditions=react-server --experimental-strip-types scripts/portal/migrate-university-photos.mjs [--plan|--check [--only=key,key]|--apply]\n"
      + "Default: offline plan (no network, no credentials). --check is network read-only and writes the manifest;\n"
      + "--apply needs NEXT_PUBLIC_SUPABASE_URL + EVO_PLATFORM_SUPABASE_SECRET_KEY in the environment only.\n");
    return 0;
  }
  const onlyArgument = argv.length === 2 && argv[0] === "--check" ? /^--only=([a-z0-9][a-z0-9-]*(?:,[a-z0-9][a-z0-9-]*)*)$/u.exec(argv[1]) : null;
  if ((argv.length > 1 && onlyArgument === null) || (argv.length === 1 && !["--plan", "--check", "--apply"].includes(argv[0]))) {
    write('{"schema":"evo-university-photos-plan/v1","status":"arguments_invalid"}\n'); return 1;
  }
  const only = onlyArgument === null ? null : onlyArgument[1].split(",");
  const mode = argv[0] === "--apply" ? "apply" : argv[0] === "--check" ? "check" : "plan";
  let library; try { library = readUniversityPhotoLibrary(); } catch { write('{"status":"library_invalid"}\n'); return 1; }
  if (mode === "plan") {
    const plan = planUniversityPhotoMigration(library);
    write(`${JSON.stringify(plan)}\n`); return plan.totals.invalid === 0 ? 0 : 1;
  }
  const writeManifest = options.writeManifest
    ?? (manifest => writeFileSync(MANIFEST_URL, `${JSON.stringify(manifest, null, 2)}\n`));
  if (mode === "check") {
    const result = await checkUniversityPhotoMigration({ library, ...options, only });
    if (result.manifest) writeManifest(result.manifest);
    write(`${JSON.stringify(result.report)}\n`); return result.exitCode;
  }
  const result = await applyUniversityPhotoMigration({ ...options, manifest: options.manifest ?? readExistingManifest() });
  if (result.manifest) writeManifest(result.manifest);
  write(`${JSON.stringify(result.report)}\n`); return result.exitCode;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runUniversityPhotoMigrationCli(process.argv.slice(2), { previous: readExistingManifest() });
}
