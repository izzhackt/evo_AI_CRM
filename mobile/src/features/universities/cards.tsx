// Карточки каталога: страна, город, вуз. Вся карточка - одна кнопка (веб: ссылка названия растянута на карточку), а «©» и
// сердечко лежат над ней отдельными элементами на углах фото и нажимаются сами по себе: так их слышит читалка
// (вложенная кнопка скрывается вместе с содержимым карточки, G44) и так же устроен веб (UniversityTile.tsx, Places.tsx).
// Новый вид (30.11.2026): белая карточка `HubCard` (радиус 20, мягкая тень только в светлой теме, без рамки), название 19 жирным,
// подпись серым. У карточки города нет энциклопедического абзаца (замечание владельца 01.12.2026, как на странице города): название,
// число вузов и «Интересный факт» серым блоком; описание `summary` в модели остаётся.
import { memo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { HubCard, font } from "@/features/hub/parts";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

import { INSET_RADIUS } from "./look";
import type { CityCard, CountryCard, TileModel, UniversityStrings } from "./model";
import { PhotoCredit } from "./PhotoCredit";
import { cityRoute, countryRoute, FavoriteHeart, geographyUrls, open, RemotePhoto, universityRoute, universityUrls, usePhotoPixels } from "./parts";
import { geographyPhotoCredit, universityPhotoCredit } from "./photos";

/** Высоты фото карточек (px). */
export const COUNTRY_PHOTO = 140;
export const CITY_PHOTO = 120;
export const TILE_PHOTO = 150;
/** Высота слоя сердечка у карточки вуза без фото: сердечко 44 pt у верхнего края, фото под ним нет. */
const NO_PHOTO_OVERLAY = 56;
/** Место справа от названия под сердечко у карточки без фото: цель 44 pt от края карточки (6) минус поле текста (16), и 2 pt запаса. */
const NO_PHOTO_HEART_INSET = 36;
/**
 * Потолок ширины копии: веб отдаёт карточке вуза копии до 640 px (`TILE_WIDTHS` в university-tiles.ts), карточке места до
 * 1200 px (`PLACE_CARD_WIDTHS`). Приложение брало ширину экрана целиком (до 1280 px), и 165 карточек Китая держали 165
 * картинок по 1-2 МБ в памяти (G47).
 */
export const TILE_PHOTO_PIXELS = 640;
export const PLACE_PHOTO_PIXELS = 1200;

/**
 * Каркас карточки: одна кнопка с подписью читалки и слой над фото для «©» и сердечка. Нажатие сжимает всю карточку, как
 * прежде (слой лежит вне кнопки, поэтому состояние нажатия хранит каркас).
 */
function CardShell({
  onPress,
  label,
  hint,
  testID,
  photoHeight,
  overlay,
  children,
}: {
  onPress: () => void;
  label: string;
  hint?: string;
  testID?: string;
  photoHeight: number;
  overlay?: ReactNode;
  children: ReactNode;
}) {
  const { tokens } = useTheme();
  const [pressed, setPressed] = useState(false);
  return (
    <HubCard style={{ overflow: "hidden", transform: [{ scale: pressed ? tokens.pressScale : 1 }] }}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress} onPressIn={() => setPressed(true)} onPressOut={() => setPressed(false)} testID={testID}>
        {children}
      </Pressable>
      {overlay ? (
        <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: photoHeight }}>
          {overlay}
        </View>
      ) : null}
    </HubCard>
  );
}

/**
 * Название и подпись под ним на карточке (19 жирным и серая строка 13,5). `endInset` - место справа под сердечко, которое лежит над
 * карточкой без фото (на фото оно стоит поверх снимка и текста не касается).
 */
function CardTitle({ title, sub, endInset = 0 }: { title: string; sub: string | null; endInset?: number }) {
  return (
    <View style={{ gap: 2, paddingRight: endInset }}>
      <Text variant="heading" style={font.cardTitle}>
        {title}
      </Text>
      {sub ? (
        <Text variant="secondary" tone="text2" style={font.sub}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

/** «Интересный факт» серым блоком внутри белой карточки (как план CSCA на «Учёбе»). */
function FactInset({ label, fact }: { label: string; fact: string }) {
  const { tokens } = useTheme();
  return (
    <View style={{ gap: 2, padding: 12, borderRadius: INSET_RADIUS, backgroundColor: tokens.bg }}>
      <Text variant="caption" tone="text2" style={font.label}>
        {label}
      </Text>
      <Text variant="secondary">{fact}</Text>
    </View>
  );
}

export function CountryCardView({ card, strings, photoActive = true }: { card: CountryCard; strings: UniversityStrings; photoActive?: boolean }) {
  const pixels = usePhotoPixels(PLACE_PHOTO_PIXELS);
  const urls = geographyUrls(card.photo, pixels);
  const [shown, setShown] = useState(urls !== null);
  return (
    <CardShell
      onPress={() => open(countryRoute(card.code))}
      label={`${card.name}. ${card.counts}`}
      testID={`country-${card.code}`}
      photoHeight={COUNTRY_PHOTO}
      overlay={card.photo !== null && shown ? <PhotoCredit credit={geographyPhotoCredit(card.photo)} strings={strings} placement="top" testID={`credit-${card.code}`} /> : null}
    >
      <RemotePhoto urls={urls} height={COUNTRY_PHOTO} label={card.name} strings={strings} rounded={false} decorative active={photoActive} onDisplay={setShown} testID={`photo-${card.code}`} />
      <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
        <CardTitle title={card.name} sub={card.counts} />
      </View>
    </CardShell>
  );
}

export function CityCardView({ card, code, strings, photoActive = true }: { card: CityCard; code: string; strings: UniversityStrings; photoActive?: boolean }) {
  const pixels = usePhotoPixels(PLACE_PHOTO_PIXELS);
  const urls = geographyUrls(card.photo, pixels);
  const [shown, setShown] = useState(urls !== null);
  return (
    <CardShell
      onPress={() => open(cityRoute(code, card.key))}
      label={[card.name, card.count, `${strings.cityFactLabel}: ${card.fact}`].join(". ")}
      testID={`city-${card.key}`}
      photoHeight={CITY_PHOTO}
      overlay={shown ? <PhotoCredit credit={geographyPhotoCredit(card.photo)} strings={strings} placement="top" testID={`credit-${card.key}`} /> : null}
    >
      <RemotePhoto urls={urls} height={CITY_PHOTO} label={card.name} strings={strings} rounded={false} decorative active={photoActive} onDisplay={setShown} testID={`photo-${card.key}`} />
      <View style={{ padding: 16, gap: 12 }}>
        <CardTitle title={card.name} sub={card.count} />
        {/* «Интересный факт», как у веба (Places.tsx, CityCards). Абзаца-описания нет (01.12.2026), `card.summary` в модели остаётся. */}
        <FactInset label={strings.cityFactLabel} fact={card.fact} />
      </View>
    </CardShell>
  );
}

/** Уровни вуза маленькими «таблетками» (веб: `.pt-chip`): серая заливка без рамки, как чипы нового вида. */
function LevelChips({ levels }: { levels: readonly string[] }) {
  const { tokens } = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }} testID="level-chips">
      {levels.map((level) => (
        <View key={level} style={{ minHeight: 26, paddingHorizontal: 10, paddingVertical: 2, justifyContent: "center", borderRadius: tokens.radiusChip, backgroundColor: tokens.bg }}>
          <Text variant="caption" tone="text2" bold>
            {level}
          </Text>
        </View>
      ))}
    </View>
  );
}

type TileViewProps = {
  tile: TileModel;
  strings: UniversityStrings;
  favored: boolean | null;
  onToggle: (id: string, next: boolean) => void;
  photoActive?: boolean;
  priority?: "low" | "normal" | "high";
};

/** Та же карточка: модель сравнивается по содержимому (экран строит её заново при каждой отрисовке), остальное - как есть. */
function sameTileProps(a: TileViewProps, b: TileViewProps): boolean {
  const x = a.tile;
  const y = b.tile;
  return (
    a.strings === b.strings &&
    a.favored === b.favored &&
    a.onToggle === b.onToggle &&
    a.photoActive === b.photoActive &&
    a.priority === b.priority &&
    (x === y || (x.id === y.id && x.name === y.name && x.place === y.place && x.intake === y.intake && x.photoKey === y.photoKey && x.levels.length === y.levels.length && x.levels.every((level, i) => level === y.levels[i])))
  );
}

/**
 * Карточка вуза: фото, место, название, уровни, ближайший набор. Сердечко (если избранное известно) в углу фото, «©» в другом.
 * Файла фото нет (нет ключа или копии в бакете: в боевом каталоге таких десятки) - блока фото нет вовсе, карточка начинается с названия,
 * а сердечко стоит у его края без белого круга (как на странице вуза, где без фото нет и шапки; P3-3 дизайн-проверки #1634).
 * `photoActive` - окно прокрутки (NearList): вдали от экрана фото не грузится. Подпись читалки собрана из всего, что видит глаз:
 * название, место, уровни, ближайший набор; «Программы и сроки» - подсказка действия. Перерисовывается, только если изменилась
 * она сама (окно прокрутки меняет `photoActive` у единиц карточек из 165, остальные не трогаются).
 */
export const UniversityTileView = memo(function UniversityTileView({
  tile,
  strings,
  favored,
  onToggle,
  photoActive = true,
  priority,
}: TileViewProps) {
  const pixels = usePhotoPixels(TILE_PHOTO_PIXELS);
  const urls = universityUrls(tile.photoKey, pixels);
  const credit = universityPhotoCredit(tile.photoKey);
  const hasPhoto = urls !== null;
  const [shown, setShown] = useState(hasPhoto);
  const label = [tile.name, tile.place, tile.levels.length > 0 ? `${strings.levelLabel}: ${tile.levels.join(", ")}` : null, `${strings.nearestIntake}: ${tile.intake}`].filter((part): part is string => part !== null && part !== "").join(". ");
  return (
    <CardShell
      onPress={() => open(universityRoute(tile.id))}
      label={label}
      hint={strings.openCard}
      testID={`tile-${tile.id}`}
      photoHeight={hasPhoto ? TILE_PHOTO : NO_PHOTO_OVERLAY}
      overlay={
        <>
          {favored !== null ? (
            <View style={{ position: "absolute", top: hasPhoto ? 10 : 6, right: hasPhoto ? 10 : 6 }}>
              <FavoriteHeart favored={favored} name={tile.name} onToggle={() => onToggle(tile.id, !favored)} strings={strings} onPhoto={hasPhoto} />
            </View>
          ) : null}
          {shown && credit !== null ? <PhotoCredit credit={credit} universityName={tile.name} strings={strings} placement="bottom" testID={`credit-${tile.id}`} /> : null}
        </>
      }
    >
      {hasPhoto ? <RemotePhoto urls={urls} height={TILE_PHOTO} label={tile.name} strings={strings} rounded={false} active={photoActive} priority={priority} onDisplay={setShown} testID={`uni-photo-${tile.id}`} /> : null}
      <View style={{ padding: 16, gap: 10 }}>
        {/* Без фото сердечку нужно место справа от названия, у карточки с фото оно лежит на снимке. Место держится и пока избранное
            не прочиталось, чтобы название не переносилось заново, когда сердечко появится. */}
        <CardTitle title={tile.name} sub={tile.place} endInset={hasPhoto ? 0 : NO_PHOTO_HEART_INSET} />
        {tile.levels.length > 0 ? <LevelChips levels={tile.levels} /> : null}
        <Text variant="secondary">
          <Text variant="secondary" tone="text2">
            {strings.nearestIntake}:{" "}
          </Text>
          {keepDateTogether(tile.intake)}
        </Text>
      </View>
    </CardShell>
  );
}, sameTileProps);

/** Дата набора переносится целиком: «30 июня 2027 г.» не рвётся, и «г.» не уходит на отдельную строку. */
export function keepDateTogether(text: string): string {
  return text.replace(/(\d{1,2})\s(\p{L}+)\s(\d{4})(\s?г\.)?/gu, (_m, day: string, month: string, year: string, suffix: string | undefined) =>
    [day, month, year].join("\u00a0") + (suffix ? `\u00a0${suffix.trim()}` : ""),
  );
}
