// Фото шапки «Главной» для Китая (новый вид 30.11.2026, макет B по выбору Айвара): кампус в Сямэне - каменные трибуны стадиона и
// здания в традиционном китайском стиле. Кадр тот же, что в обзоре CSCA (src/content/csca/photos.json, Pexels License, автор и
// источник в «©»), его файлы уже в сборке приложения - скачивать нечего. Университет не называется: Pexels его не называет.
// Другие страны - по-прежнему фото столицы из каталога (`capital-photo.ts`); если кадр не загрузился - тоже фото столицы.
import { cscaOverviewPhoto } from "@web/lib/portal/csca-overview";

import type { HeroPhoto } from "@/features/home/HomeHero";
import { photoSource } from "@/features/learning/csca/overview-photos";

/** Страна поступления, у которой в шапке кампус, а не столица. */
export const CAMPUS_HERO_COUNTRY = "CN";
const CAMPUS_KEY = "campus-xiamen";

/** Кадр кампуса для шапки; `null` - страна не Китай или файла кадра в сборке нет. */
export function campusHeroPhoto(country: string | null): HeroPhoto | null {
  if (country !== CAMPUS_HERO_COUNTRY) return null;
  const photo = cscaOverviewPhoto(CAMPUS_KEY);
  const local = photoSource(photo);
  if (local === null) return null;
  return {
    urls: { sized: null, original: `csca:${photo.key}` },
    local,
    credit: { kind: "author", author: photo.author, authorUrl: photo.authorUrl, license: photo.licence, licenseUrl: photo.licenceUrl, sourceUrl: photo.sourceUrl, sourceName: photo.sourceName },
  };
}
