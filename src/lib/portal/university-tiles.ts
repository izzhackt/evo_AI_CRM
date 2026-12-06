import "server-only";

import type { TilePhoto, UniversityTileModel, UniversityTileStrings } from "@/components/portal/universities/UniversityTile";
import type { Locale } from "../i18n-data.ts";
import { UNIVERSITY_PHOTOS, type PublishedUniversity, type UniversityPhotoKey } from "../platform-university-catalog.ts";
import { geographyPhotoSources, managedUniversityPhotoUrl, universityPhotoSrcSet } from "../university-photo-url.ts";
import type { PortalStrings } from "./i18n.ts";
import {
  localizedText,
  universityHref,
  universitySearchText,
  type GeographyPhoto,
  type IndexUniversity,
  type StudentUniversityIndex,
} from "./university-index.ts";
import { universityCountryLabel, universityLevelKey, universityLevels } from "./universities.ts";

/**
 * Модели карточек вузов и фото мест для экранов S3. Серверный слой: адреса
 * фото (managed-копии и Image Transformations) знает только сервер, карточка
 * получает готовые строки. Фото вуза студенту показывается только из нашего
 * бакета: без managed-копии будет заглушка, а не hotlink с сайта вуза (план
 * 4.4, приёмка 7.6.5).
 */

type Strings = PortalStrings<"universities">;

/** Ширины уменьшенных копий фото вуза в карточке (как в S1: 480w и 640w). */
const TILE_WIDTHS = [480, 640] as const;

/**
 * Фото карточки вуза. Автор и лицензия фото есть в библиотеке (`UNIVERSITY_PHOTOS`), намеренно не рисуются (решение владельца
 * 07.12.2026): в модель карточки они не попадают.
 */
export function universityTilePhoto(photoKey: UniversityPhotoKey | null): TilePhoto | null {
  const entry = photoKey ? UNIVERSITY_PHOTOS[photoKey] : null;
  const src = managedUniversityPhotoUrl(photoKey);
  if (!entry || src === null) return null;
  return { src, srcSet: universityPhotoSrcSet(photoKey, TILE_WIDTHS), alt: entry.caption };
}

/** Подпись места вуза: город из карточки города, иначе строка карточки вуза. */
export function universityPlace(index: StudentUniversityIndex, item: IndexUniversity, locale: Locale): string {
  const country = universityCountryLabel(item.country, locale);
  const city = item.cityKey ? index.cities.find((entry) => entry.key === item.cityKey) : undefined;
  const cityName = city ? localizedText(city.name, locale) : item.cityLabel;
  return cityName ? `${cityName} · ${country}` : country;
}

export function indexTileModel(
  index: StudentUniversityIndex,
  item: IndexUniversity,
  options: Readonly<{ strings: Strings; locale: Locale; now: Date; favoriteIds: readonly string[] | null; showPlace: boolean }>,
): UniversityTileModel {
  return {
    id: item.id,
    name: item.name,
    href: universityHref(item.id),
    place: options.showPlace ? universityPlace(index, item, options.locale) : null,
    levels: item.levels.map((level) => options.strings[universityLevelKey(level)]),
    photo: universityTilePhoto(item.photoKey),
    favored: options.favoriteIds === null ? null : options.favoriteIds.includes(item.id),
    search: universitySearchText(index, item),
  };
}

/** Карточка «Избранного» по полной опубликованной карточке вуза. */
export function publishedTileModel(
  item: PublishedUniversity,
  options: Readonly<{ strings: Strings; locale: Locale; now: Date; favored: boolean | null }>,
): UniversityTileModel {
  const content = item.content;
  const country = universityCountryLabel(content.country, options.locale);
  return {
    id: item.id,
    name: content.name,
    href: universityHref(item.id),
    place: content.city ? `${content.city} · ${country}` : country,
    levels: universityLevels(content).map((level) => options.strings[universityLevelKey(level)]),
    photo: universityTilePhoto(content.photoKey),
    favored: options.favored,
  };
}

export function tileStrings(strings: Strings): UniversityTileStrings {
  return {
    favoriteAdd: strings.favoriteAdd,
    favoriteRemove: strings.favoriteRemove,
    favoriteError: strings.favoriteError,
    levelLabel: strings.levelLabel,
    openCard: strings.openCard,
    photoMissing: strings.photoMissing,
    photoFailed: strings.photoFailed,
  };
}

export type PlacePhoto = Readonly<{
  src: string;
  srcSet: string | null;
  width: number;
  height: number;
}>;

/** Ширины копий фото мест: карточка (до ~400 px) и шапка (до ширины колонки). */
export const PLACE_CARD_WIDTHS = [480, 800, 1200] as const;
export const PLACE_HERO_WIDTHS = [800, 1200, 1600, 2000] as const;

/**
 * Столица страны поступления — город каталога (миграция 283), чьё фото стоит фоном шапки «Пути поступления» на
 * «Главной» (18.11.2026). У ОАЭ Абу-Даби в каталоге нет: берётся фото страны; нет и его — шапка без фото.
 */
const CAPITAL_CITY: Readonly<Record<string, string>> = {
  CN: "beijing",
  MY: "kuala-lumpur",
  AE: "abu-dhabi",
  TR: "ankara",
  IT: "rome",
  CZ: "prague",
};

export function capitalPhoto(index: StudentUniversityIndex, country: string): PlacePhoto | null {
  const city = index.cities.find((item) => item.country === country && item.key === CAPITAL_CITY[country]);
  const photo = city?.photo ?? index.countries.find((item) => item.code === country)?.photo ?? null;
  return placePhoto(photo, PLACE_HERO_WIDTHS);
}

export function placePhoto(photo: GeographyPhoto | null, widths: readonly number[]): PlacePhoto | null {
  if (photo === null) return null;
  const sources = geographyPhotoSources(photo.path, widths.filter((width) => width < photo.width));
  if (sources === null) return null;
  // Оригинал: последний вариант набора: экрану шире копий нужен он сам.
  const srcSet = sources.srcSet === null ? null : `${sources.srcSet}, ${sources.src} ${photo.width}w`;
  // Автор, источник и лицензия (`photo.author`, `photo.license`...) есть в индексе каталога, намеренно не рисуются.
  return { src: sources.src, srcSet, width: photo.width, height: photo.height };
}
