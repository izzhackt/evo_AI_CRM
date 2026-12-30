/**
 * «Быстрые ответы» — пакеты (миграция 506): название, текст по желанию и файлы. Чистые правила без сервера и React: ими
 * пользуются экран, чат и маршрут загрузки. Что читать, менять и отправлять, решает база; те же числа сверяет тест.
 */

import { QUICK_REPLY_BODY_LIMIT } from "./quick-replies.ts";

export const QUICK_REPLY_PACKAGE_MAX_FILES = 20;
export const QUICK_REPLY_FILE_MAX_BYTES = 30_000_000;
export const QUICK_REPLY_PACKAGE_MAX_BYTES = 100_000_000;
/** Файл больше этого клиент получает ссылкой: Wazzup принимает по API не больше 10 МБ на файл. */
export const QUICK_REPLY_ATTACH_MAX_BYTES = 10_000_000;
export const QUICK_REPLY_FILE_NAME_LIMIT = 100;
/** Столько знаков берём с запасом на строку ссылки на большой файл: подпись, адрес портала и код. */
export const QUICK_REPLY_LINK_LINE_CHARS = 90;

export const QUICK_REPLY_FILE_MIMES = ["image/jpeg", "image/png", "video/mp4", "application/pdf"] as const;
export type QuickReplyMime = (typeof QUICK_REPLY_FILE_MIMES)[number];

const EXTENSIONS: Readonly<Record<QuickReplyMime, readonly string[]>> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "video/mp4": ["mp4"],
  "application/pdf": ["pdf"],
};

/** `accept` выбора файла: типы и расширения. */
export const QUICK_REPLY_FILE_ACCEPT = [...QUICK_REPLY_FILE_MIMES, ...Object.values(EXTENSIONS).flat().map((ext) => `.${ext}`)].join(",");

export function isQuickReplyMime(value: unknown): value is QuickReplyMime {
  return (QUICK_REPLY_FILE_MIMES as readonly unknown[]).includes(value);
}

export function quickReplyExtension(name: string): string {
  const match = /\.([a-z0-9]{1,8})$/iu.exec(name);
  return match ? match[1].toLowerCase() : "";
}

/** Тип по расширению: только подсказка до загрузки, настоящий тип сервер определяет по байтам. */
export function quickReplyMimeByName(name: string): QuickReplyMime | null {
  const ext = quickReplyExtension(name);
  return QUICK_REPLY_FILE_MIMES.find((mime) => EXTENSIONS[mime].includes(ext)) ?? null;
}

const MP4_BRANDS = new Set(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "mp71", "avc1", "M4V ", "M4VP", "MSNV", "dash", "mmp4"]);
/** QuickTime (.mov) и семейство HEIF (.heic, .avif) тоже начинаются с `ftyp`, но это не MP4 и клиент их может не открыть. */
const NOT_MP4_BRANDS = new Set(["qt  ", "heic", "heix", "heif", "hevc", "mif1", "msf1", "avif", "avis"]);

const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
const startsWith = (bytes: Uint8Array, magic: readonly number[]) => magic.every((value, index) => bytes[index] === value);

/** Настоящий тип файла по первым байтам; `null` — не JPEG, не PNG, не PDF и не MP4. */
export function sniffQuickReplyMime(bytes: Uint8Array): QuickReplyMime | null {
  if (bytes.length < 12) return null;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (ascii(bytes, 0, 5) === "%PDF-") return "application/pdf";
  if (ascii(bytes, 4, 8) !== "ftyp") return null;
  // Размер блока пишет отправитель файла: настоящий `ftyp` — десятки байт, дальше 4 КБ не читаем.
  const size = Math.min(((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0, bytes.length, 4096);
  const major = ascii(bytes, 8, 12);
  if (NOT_MP4_BRANDS.has(major)) return null;
  const compatible: string[] = [];
  for (let at = 16; at + 4 <= size; at += 4) compatible.push(ascii(bytes, at, at + 4));
  return [major, ...compatible].some((brand) => MP4_BRANDS.has(brand)) ? "video/mp4" : null;
}

/** Имя, которое увидит клиент: без пути и знаков, недопустимых в имени файла, с расширением по настоящему типу. */
export function quickReplyFileName(original: string, mime: QuickReplyMime): string {
  const base = original.split(/[\\/]/u).pop() ?? "";
  const ext = EXTENSIONS[mime].includes(quickReplyExtension(base)) ? quickReplyExtension(base) : EXTENSIONS[mime][0];
  const stem = (EXTENSIONS[mime].includes(quickReplyExtension(base)) ? base.slice(0, -(ext.length + 1)) : base)
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|\s]+/gu, " ")
    .replace(/^[ .]+|[ .]+$/gu, "");
  const limit = QUICK_REPLY_FILE_NAME_LIMIT - ext.length - 1;
  const cut = Array.from(stem).slice(0, limit).join("").trim();
  return `${cut || (mime === "video/mp4" ? "video" : mime === "application/pdf" ? "document" : "photo")}.${ext}`;
}

/** В одном пакете имена разные (без учёта регистра): повтору дописывается номер перед расширением. */
export function quickReplyUniqueName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((value) => value.toLocaleLowerCase("ru")));
  if (!used.has(name.toLocaleLowerCase("ru"))) return name;
  const dot = name.lastIndexOf(".");
  const stem = Array.from(name.slice(0, dot));
  const ext = name.slice(dot);
  for (let number = 2; ; number += 1) {
    const suffix = ` ${number}${ext}`;
    const candidate = `${stem.slice(0, QUICK_REPLY_FILE_NAME_LIMIT - suffix.length).join("").trim()}${suffix}`;
    if (!used.has(candidate.toLocaleLowerCase("ru"))) return candidate;
  }
}

/** Проверка выбранного файла до загрузки. `null` — подходит. */
export function quickReplyFileProblem(file: Readonly<{ name: string; size: number }>): string | null {
  if (quickReplyMimeByName(file.name) === null) {
    return /\.(mov|heic|heif)$/iu.test(file.name)
      ? "MOV и HEIC клиент может не открыть. Нужен MP4 или JPEG."
      : "Подходят фото JPEG и PNG, видео MP4 и PDF.";
  }
  if (file.size === 0) return "Файл пустой.";
  if (file.size > QUICK_REPLY_FILE_MAX_BYTES) return "Файл больше 30 МБ.";
  return null;
}

/** Что мешает сохранить пакет. `null` — можно сохранять. */
export function quickReplyPackageProblem(
  draft: Readonly<{ title: string; body: string; files: readonly Readonly<{ byteSize: number }>[] }>,
): string | null {
  if (draft.title.trim() === "") return "Назовите пакет.";
  if (draft.body.trim() === "" && draft.files.length === 0) return "Добавьте текст или файл.";
  if (draft.files.length > QUICK_REPLY_PACKAGE_MAX_FILES) return `В пакете не больше ${QUICK_REPLY_PACKAGE_MAX_FILES} файлов.`;
  if (draft.files.reduce((sum, file) => sum + file.byteSize, 0) > QUICK_REPLY_PACKAGE_MAX_BYTES) return "Файлы пакета вместе больше 100 МБ.";
  // Текст и ссылки уходят одним сообщением.
  const links = draft.files.filter((file) => file.byteSize > QUICK_REPLY_ATTACH_MAX_BYTES).length;
  if (draft.body.trim().length + links * QUICK_REPLY_LINK_LINE_CHARS > QUICK_REPLY_BODY_LIMIT) {
    return "Текст вместе со ссылками на большие файлы слишком длинный — сократите.";
  }
  return null;
}

/** Что лежит в пакете, одной строкой: «5 фото · 2 видео · PDF». */
export function quickReplyFilesSummary(files: readonly Readonly<{ mime: QuickReplyMime }>[]): string {
  const count = (test: (mime: QuickReplyMime) => boolean) => files.filter((file) => test(file.mime)).length;
  const photos = count((mime) => mime.startsWith("image/"));
  const videos = count((mime) => mime === "video/mp4");
  const pdfs = count((mime) => mime === "application/pdf");
  return [photos ? `${photos} фото` : "", videos ? `${videos} видео` : "", pdfs ? (pdfs === 1 ? "PDF" : `${pdfs} PDF`) : ""]
    .filter(Boolean).join(" · ");
}

export type QuickReplyPackageFile = Readonly<{
  id: string;
  name: string;
  mime: QuickReplyMime;
  byteSize: number;
  sendable: boolean;
  /** Код ссылки `/f/<код>`: есть только у файла больше 10 МБ и только тому, кто может отправлять или править. */
  link: string | null;
}>;

export type QuickReplyPackage = Readonly<{
  id: string;
  /** shared — общий, changed — своя копия общего, own — только свой. */
  source: "shared" | "changed" | "own";
  title: string;
  body: string;
  version: number;
  files: readonly QuickReplyPackageFile[];
}>;

export type QuickReplyPackages = Readonly<{
  canEdit: boolean;
  canEditShared: boolean;
  packages: readonly QuickReplyPackage[];
  /** Общие пакеты, которые этот сотрудник убрал у себя. */
  hidden: readonly Readonly<{ id: string; title: string; version: number }>[];
}>;

const LINK_TOKEN = /^[0-9a-f]{32}$/u;
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const rows = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.flatMap((item): Record<string, unknown>[] => { const row = record(item); return row ? [row] : []; }) : [];

function parseFile(row: Record<string, unknown>): QuickReplyPackageFile | null {
  const { id, name, mime, byteSize, sendable, link } = row;
  if (typeof id !== "string" || typeof name !== "string" || !isQuickReplyMime(mime) || !Number.isSafeInteger(byteSize)) return null;
  return { id, name, mime, byteSize: byteSize as number, sendable: sendable === true, link: typeof link === "string" && LINK_TOKEN.test(link) ? link : null };
}

/** Терпимое чтение ответа `quick_reply_packages_v1`: лишние ключи и непонятные строки пропускаются; `null` — не тот ответ. */
export function parseQuickReplyPackages(value: unknown): QuickReplyPackages | null {
  const root = record(value);
  if (!root || !Array.isArray(root.packages)) return null;
  const packages = rows(root.packages).flatMap((row): QuickReplyPackage[] => {
    const { id, source, title, body, version } = row;
    if (typeof id !== "string" || typeof title !== "string" || title.trim() === "" || !Number.isSafeInteger(version)) return [];
    if (source !== "shared" && source !== "changed" && source !== "own") return [];
    const files = rows(row.files).flatMap((file) => parseFile(file) ?? []);
    return [{ id, source, title: title.trim(), body: typeof body === "string" ? body : "", version: version as number, files }];
  });
  const hidden = rows(root.hidden).flatMap((row) =>
    typeof row.id === "string" && typeof row.title === "string" && Number.isSafeInteger(row.version)
      ? [{ id: row.id, title: row.title, version: row.version as number }]
      : []);
  return { canEdit: root.canEdit === true, canEditShared: root.canEditShared === true, packages, hidden };
}
