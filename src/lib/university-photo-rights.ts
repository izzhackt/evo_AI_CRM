/**
 * Права на фото вузов (план 4.4, решение владельца Р3 от 16.10.2026).
 *
 * Фото с открытой лицензией (CC, FAL, PD) переносятся в бакет как раньше
 * (`open_license`). Отдельная категория `official_media_owner_accepted`:
 * фото с собственного сайта вуза без открытой лицензии. Это риск владельца,
 * принятый в Р3 (план 13): источник, дата и вуз хранятся в манифесте, по
 * запросу правообладателя фото снимается в течение суток.
 *
 * Категория узкая, прежняя проверка лицензий для остальных источников не
 * ослабляется: точная строка лицензии библиотеки, вуз шести стран каталога
 * студента и страница источника на домене официального сайта этого вуза
 * (`websiteUrl` проверенной карточки). Сайты партнёров, «общего кампуса»,
 * родственных школ и поставщиков в неё не входят.
 *
 * Узкая категория для фото с сайтов агентств (`agency_media_owner_accepted`) описана в конце файла.
 *
 * Модуль без зависимостей: его читают и скрипт переноса (Node), и экраны.
 */

export const PHOTO_RIGHTS_OPEN_LICENSE = "open_license";
export const PHOTO_RIGHTS_OFFICIAL_MEDIA = "official_media_owner_accepted";
export const PHOTO_RIGHTS_AGENCY_MEDIA = "agency_media_owner_accepted";
export type UniversityPhotoRights =
  | typeof PHOTO_RIGHTS_OPEN_LICENSE
  | typeof PHOTO_RIGHTS_OFFICIAL_MEDIA
  | typeof PHOTO_RIGHTS_AGENCY_MEDIA;

/** Точные строки лицензий библиотеки для собственного сайта вуза. */
export const OFFICIAL_MEDIA_LICENSES: readonly string[] = Object.freeze([
  "Official-source embedding; no reuse license stated",
  "All rights reserved; official-source embedding",
]);

export function isOfficialMediaLicense(license: string): boolean {
  return OFFICIAL_MEDIA_LICENSES.includes(license);
}

/**
 * Домен сайта по имени хоста: два последних уровня, а для зон вида
 * `edu.cn`, `ac.ae`, `edu.my`, `com.tr` три (`www.zju.edu.cn` и
 * `admission.zju.edu.cn` дают `zju.edu.cn`).
 */
export function siteDomain(hostname: string): string {
  const labels = hostname.toLowerCase().replace(/\.$/u, "").split(".");
  const secondLevel = labels.length >= 3 && labels.at(-1)!.length === 2
    && ["ac", "com", "edu", "gov", "net", "org"].includes(labels.at(-2)!);
  return labels.slice(secondLevel ? -3 : -2).join(".");
}

function httpsHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname ? parsed.hostname : null;
  } catch {
    return null;
  }
}

/** Страница источника фото лежит на домене официального сайта вуза. */
export function onOfficialSite(sourceUrl: string, websiteUrl: string): boolean {
  const source = httpsHost(sourceUrl);
  const site = httpsHost(websiteUrl);
  return source !== null && site !== null && siteDomain(source) === siteDomain(site);
}

/**
 * Отдельная узкая категория `agency_media_owner_accepted` (решение владельца 07.12.2026, дословно «да мой риск / ставь»
 * на вопрос, можно ли ставить на карточки вузов фото с сайтов агентств eduprchina и china-admissions; запись в
 * docs/design/v3/product.md). Решение Р3 для остальных источников не меняется: категория пропускает ТОЛЬКО явный список
 * карточек ниже. Источник фото у карточки один из двух:
 * - адрес файла на сайте агентства: и страница источника, и сам файл на домене агентства, названном для карточки;
 * - файл, который прислал владелец (`ownerFile`: имя файла рядом с проектом и sha256; байты читаются с диска и сверяются):
 *   у этих кадров нет адреса (eduprchina за логином, кадр увеличен), поэтому проверяется карточка, сайт агентства
 *   (`site` и домен страницы источника) и sha256 файла. Файл владельца разрешён только здесь, для открытой лицензии и
 *   официальных медиа вуза источник по-прежнему только адрес.
 * Другой вуз, другое агентство или тот же вуз с другого домена в категорию не попадают. Как и в Р3, источник, дата и вуз
 * хранятся в манифесте, по запросу правообладателя фото снимается в течение суток. Текста на экранах категория не добавляет:
 * подписей у фото нет (решение владельца 07.12.2026).
 */
export const AGENCY_MEDIA_LICENSE = "Agency-source embedding; owner-accepted risk; no reuse license stated";
export const OWNER_FILE_PREFIX = "owner-file:";
export type OwnerFileSite = "studyinchina" | "eduprchina";
export type AgencyPhotoRule = Readonly<{ domains: readonly string[]; ownerFileSite?: OwnerFileSite }>;
export const AGENCY_MEDIA_PHOTOS: Readonly<Record<string, AgencyPhotoRule>> = Object.freeze({
  "china-west-normal-university": Object.freeze({ domains: Object.freeze(["china-admissions.com"]) }),
  "fujian-agriculture-and-forestry-university": Object.freeze({ domains: Object.freeze(["china-admissions.com"]) }),
  "henan-university-of-science-and-technology": Object.freeze({ domains: Object.freeze(["china-admissions.com"]) }),
  "huanghuai-university": Object.freeze({ domains: Object.freeze(["china-admissions.com"]) }),
  "zhejiang-university-of-science-and-technology": Object.freeze({ domains: Object.freeze(["china-admissions.com"]) }),
  // Файлы владельца (07.12.2026): сайт studyinchina и eduprchina. Точный домен studyinchina у кадров не сохранился.
  "bohai-university": Object.freeze({ domains: Object.freeze(["studyinchinas.com", "studyinchina.com.my"]), ownerFileSite: "studyinchina" as const }),
  "fuzhou-university-of-international-studies-and-trade": Object.freeze({ domains: Object.freeze(["studyinchinas.com", "studyinchina.com.my"]), ownerFileSite: "studyinchina" as const }),
  "shanghai-lixin-university-of-accounting-and-finance": Object.freeze({ domains: Object.freeze(["eduprchina.com"]), ownerFileSite: "eduprchina" as const }),
  "university-of-science-and-technology-liaoning": Object.freeze({ domains: Object.freeze(["eduprchina.com"]), ownerFileSite: "eduprchina" as const }),
});

export function isAgencyMediaLicense(license: string): boolean {
  return license === AGENCY_MEDIA_LICENSE;
}

/** Запись библиотеки с файлом владельца: `ownerFile` и `path` вида `owner-file:<имя файла>`. */
export type OwnerFileRef = Readonly<{ sha256: string; site: string; note?: string }>;
export const OWNER_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.(?:jpg|jpeg|png|webp)$/u;
export function ownerFileName(path: string): string | null {
  if (!path.startsWith(OWNER_FILE_PREFIX)) return null;
  const name = path.slice(OWNER_FILE_PREFIX.length);
  return OWNER_FILE_NAME.test(name) ? name : null;
}

/**
 * Фото ключа `key` с точной строкой лицензии категории, страницей источника на домене агентства и источником, который
 * правило карточки допускает: файл на домене агентства или файл владельца (`ownerFile`). `record` - запись библиотеки
 * (`path` - адрес файла или `owner-file:<имя>`, `sourceUrl` - страница источника).
 */
export function agencyMediaAllowed(
  key: string,
  record: Readonly<{ license: string; path: string; sourceUrl: string; ownerFile?: OwnerFileRef }>,
): boolean {
  if (!Object.hasOwn(AGENCY_MEDIA_PHOTOS, key) || !isAgencyMediaLicense(record.license)) return false;
  const rule = AGENCY_MEDIA_PHOTOS[key]!;
  const page = httpsHost(record.sourceUrl);
  if (page === null || !rule.domains.includes(siteDomain(page))) return false;
  if (rule.ownerFileSite !== undefined) {
    // Только файл владельца с названным сайтом, именем и sha256; адрес вместо файла для этой карточки не принимается.
    const owner = record.ownerFile;
    return owner !== undefined && owner.site === rule.ownerFileSite && /^[0-9a-f]{64}$/u.test(owner.sha256) && ownerFileName(record.path) !== null;
  }
  if (record.ownerFile !== undefined) return false;
  const file = httpsHost(record.path);
  return file !== null && rule.domains.includes(siteDomain(file));
}
