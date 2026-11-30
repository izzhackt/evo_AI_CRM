// «Мой список» на «Главной» (HomeList.tsx, веб #1355): вкладки «Вузы» и «Программы» с числом и полные списки под ними.
// Числа стоят прямо во вкладках: прежних плиток «Поступления» нет. Новый вид (вариант B «Живой EVO», 30.11.2026): заголовок
// раздела и вкладки-чипы в одной строке, под ними лента вузов карточками с фото 280 x 180 прямо на листе.
// Чтения общие с «Главной» (избранное читается один раз), сбой одного списка не трогает второй.
import { router } from "expo-router";
import { Landmark } from "lucide-react-native";
import { PixelRatio, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import type { CatalogPreparation } from "@web/lib/portal/catalog-preparations";
import type { PublishedUniversity } from "@web/lib/platform-university-catalog";
import { universityCountryLabel } from "@web/lib/portal/universities";

import { HOME_FAVORITES_LIMIT, type HomeListTab } from "@/domain/home-model";
import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey, useFavorites, usePreparations } from "@/api/queries";
import { FavoritesAll } from "@/features/home/FavoritesAll";
import { nearestIntakeLine } from "@/features/home/HomeCards";
import { SHEET_GHOST_BUTTON, SectionHead, SheetCard } from "@/features/home/sheet";
import { go } from "@/features/portal/navigation";
import { PendingPackagesLink } from "@/features/preparations/PendingPackagesLink";
import { preparationHref } from "@/features/preparations/routes";
import { RemotePhoto, universityUrls } from "@/features/universities/parts";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { CardSkeleton, EmptyBlock, InlineAlert, LinkButton, MIN_TARGET } from "@/ui/CardParts";
import { announce } from "@/ui/a11y";
import { Enter, PressableScale } from "@/ui/motion";
import { Text } from "@/ui/Text";

/**
 * «Мои программы» (веб PreparationList): вуз, название программы ссылкой, набор, статус, пометка про срок и «Открыть»
 * кнопкой - обе ведут на экран программы `/portal/preparations/<applicationId>` (`preparationHref`).
 */
function ProgramRow({ item, first }: { item: CatalogPreparation; first: boolean }) {
  const { t } = useLang();
  const { tokens } = useTheme();
  const preparations = t("preparations");
  const program = item.content.programs.find((entry) => entry.id === item.programId);
  const intake = program?.intakes.find((entry) => entry.id === item.intakeId);
  const status = preparations[`status.${item.applicationStatus}`];
  const title = program?.title ?? item.content.name;
  const open = () => router.navigate(preparationHref(item.applicationId));
  return (
    <View
      style={{ gap: 12, paddingVertical: 16, borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: tokens.line }}
      testID={`program-${item.applicationId}`}
    >
      <View style={{ gap: 2 }}>
        <Text variant="secondary" tone="text2">
          {item.content.name}
        </Text>
        <Pressable
          accessibilityRole="link"
          onPress={open}
          testID={`program-link-${item.applicationId}`}
          style={{ minHeight: MIN_TARGET, justifyContent: "center" }}
        >
          <Text variant="heading">{title}</Text>
        </Pressable>
        {intake ? (
          <Text variant="secondary" tone="text2">
            {intake.label}
          </Text>
        ) : null}
        <Text variant="secondary" bold style={{ marginTop: 6 }}>
          {status}
        </Text>
        {item.deadlineStateAtSelection === "needs_confirmation" ? (
          <Text variant="secondary" tone="text2">
            {preparations.savedDeadline}
          </Text>
        ) : null}
      </View>
      <Button variant="ghost" label={preparations.open} accessibilityLabel={`${preparations.open}: ${title}`} onPress={open} testID={`program-open-${item.applicationId}`} style={SHEET_GHOST_BUTTON} />
    </View>
  );
}

/**
 * Лента вбок (веб, 18.11.2026: на телефоне вузы - лента, карточка на 78% ширины, край следующей виден; макет нового вида: фото
 * около 280 x 180). Лента идёт от края до края листа и держит отступ листа.
 */
const STRIP_SHARE = 0.78;
const STRIP_GAP = 12;
const STRIP_MAX_CARD = 320;
/** Фото карточки одной высоты при любой ширине: 280 x 180 у макета. */
const FAV_PHOTO_RATIO = 180 / 280;
/** Скругление фото карточки вуза (макет). */
const FAV_PHOTO_RADIUS = 18;
/** Сколько первых карточек ленты входят по очереди. */
const FAV_ENTER_LIMIT = 6;

/** Ширина карточки ленты: доля ширины списка (экран без полей по 16), не шире предела (на планшете лента остаётся лентой). */
export function stripCardWidth(windowWidth: number): number {
  return Math.min(STRIP_MAX_CARD, Math.round((windowWidth - 32) * STRIP_SHARE));
}

/** Первая буква заглавная: «подача до 1 мая» -> «Подача до 1 мая» (веб `::first-letter`). */
const capitalized = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/**
 * Карточка избранного вуза (перенесено из #1423, Айвар; как HomeFavorites на вебе): фото кампуса из нашего бакета,
 * название, «город · страна» и ближайший срок подачи или старт тем же текстом, что у карточек каталога. Нет фото - серая
 * подложка без надписи. Вся карточка - переход на вуз.
 */
function FavoriteCard({ item, width, now, index }: { item: PublishedUniversity; width: number; now: Date; index: number }) {
  const { lang, t } = useLang();
  const universities = t("universities");
  const country = universityCountryLabel(item.content.country, lang);
  const place = item.content.city ? `${item.content.city} · ${country}` : country;
  // Веб HomeFavorites: строка набора только при открытом наборе; «даты уточняются» на карточке не пишется.
  const intakeLine = nearestIntakeLine(item, lang, now, universities);
  const intake = intakeLine === null ? null : capitalized(intakeLine);
  const card = (
    <PressableScale
      accessibilityRole="button"
      // Метка заменяет видимые строки для читалки, поэтому несёт все: у ссылки веба текст - название, место и набор.
      accessibilityLabel={[item.content.name, place, intake].filter((part): part is string => part !== null).join(". ")}
      onPress={() => go(`/universities/${item.id}`)}
      testID={`fav-${item.id}`}
      style={{ width, minHeight: MIN_TARGET }}
    >
      <View style={{ gap: 4 }}>
        <View style={{ borderRadius: FAV_PHOTO_RADIUS, overflow: "hidden" }}>
          <RemotePhoto
            urls={universityUrls(item.content.photoKey, Math.round(width * PixelRatio.get()))}
            height={Math.round(width * FAV_PHOTO_RATIO)}
            label={item.content.name}
            strings={universities}
            rounded={false}
            quiet
            testID={`fav-photo-${item.id}`}
          />
        </View>
        <Text variant="body" numberOfLines={2} style={{ marginTop: 8, fontFamily: sansFont("bold"), fontSize: 17, lineHeight: 22 }}>
          {item.content.name}
        </Text>
        <Text variant="secondary" tone="text2" style={{ fontSize: 14, lineHeight: 19 }}>
          {place}
        </Text>
        {intake !== null ? (
          <Text variant="secondary" testID={`fav-intake-${item.id}`} style={{ fontSize: 14, lineHeight: 19, fontFamily: sansFont("semibold") }}>
            {intake}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
  // Первые шесть карточек входят по очереди (веб: `.pt-home-fav-grid > :nth-child(-n + 6)`).
  return index < FAV_ENTER_LIMIT ? <Enter index={index}>{card}</Enter> : card;
}

/**
 * Вкладка «Мои программы» (веб PreparationList): заголовок и ссылка в каталог («Добавить программу», а пока выбор закрыт
 * для дела - «Каталог университетов»), пояснение, строки программ или пустое состояние. Сбой чтения - плашка с повтором
 * на языке приложения: веб зовёт «Обновите страницу» (`listUnavailable`), у телефона страницы нет.
 */
function ProgramsTab({ preparations }: { preparations: ReturnType<typeof usePreparations> }) {
  const { m, t } = useLang();
  const { canSelectPrograms } = usePortalApi();
  const strings = t("preparations");
  if (preparations.data === undefined) {
    return preparations.status === "error" ? (
      <InlineAlert message={m(loadErrorKey(preparations.error))} retryLabel={m("gate.retry")} onRetry={() => void preparations.refetch()} testID="programs-error" />
    ) : (
      <CardSkeleton label={`${strings.title}. ${m("state.loading")}`} />
    );
  }
  const items = preparations.data;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12 }}>
        <Text variant="heading" accessibilityRole="header">
          {strings.title}
        </Text>
        <LinkButton label={canSelectPrograms ? strings.catalog : strings.catalogBrowse} onPress={() => go("/universities")} testID="programs-catalog" />
      </View>
      <Text variant="secondary" tone="text2">
        {strings.lead}
      </Text>
      {items.length === 0 ? (
        <Text variant="body" testID="programs-empty" style={{ marginVertical: 8 }}>
          {canSelectPrograms ? strings.empty : strings.emptyBrowse}
        </Text>
      ) : (
        <View accessibilityRole="list">
          {items.map((item, index) => (
            <ProgramRow key={item.applicationId} item={item} first={index === 0} />
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * Вкладки «Мой список» чипами справа от заголовка (макет: выбранная - тёмная, вторая - белая с рамкой). Смысл тот же, что у
 * вкладок веба (`role="tablist"`, `aria-selected`): группа с именем, у чипа роль вкладки и состояние «выбрано».
 */
function ListTabs({ tab, onChange, counts }: { tab: HomeListTab; onChange: (tab: HomeListTab) => void; counts: Readonly<Record<HomeListTab, number | null>> }) {
  const { m, t } = useLang();
  const { tokens } = useTheme();
  const admission = t("admission");
  const options: readonly { value: HomeListTab; label: string }[] = [
    { value: "universities", label: admission["tab.universities"] },
    { value: "programs", label: m("home.tabPrograms") },
  ];
  return (
    <View accessibilityRole="tablist" accessibilityLabel={admission.tabsLabel} testID="tab-group" style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8 }}>
      {options.map((option) => {
        const active = option.value === tab;
        const count = counts[option.value];
        const label = count !== null ? `${option.label} ${count}` : option.label;
        return (
          // Цель нажатия 44 по высоте, сам чип 36 (макет): запас прозрачный.
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={label}
            onPress={() => onChange(option.value)}
            testID={`tab-${option.value}`}
            style={({ pressed }) => ({ minHeight: MIN_TARGET, justifyContent: "center", opacity: pressed ? 0.8 : 1 })}
          >
            <View
              testID={`tab-chip-${option.value}`}
              style={{
                minHeight: 36,
                paddingHorizontal: 14,
                borderRadius: tokens.radiusChip,
                borderWidth: 1,
                borderColor: active ? tokens.text : tokens.line,
                backgroundColor: active ? tokens.text : tokens.surface,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text variant="secondary" numberOfLines={1} style={{ color: active ? tokens.surface : tokens.text, fontFamily: sansFont("semibold"), fontVariant: ["tabular-nums"] }}>
                {label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function HomeList({
  tab,
  onTabChange,
  favoritesAll,
  onFavoritesAll,
  now,
}: {
  tab: HomeListTab;
  onTabChange: (tab: HomeListTab) => void;
  /** Открыт ли полный список избранного со сравнением («Всё избранное»); состояние держит экран, чтобы сбросить его ссылкой и вкладкой. */
  favoritesAll: boolean;
  onFavoritesAll: (open: boolean) => void;
  now: Date;
}) {
  const { m, t, format } = useLang();
  const favorites = useFavorites();
  const preparations = usePreparations();
  const home = t("home");
  const favoritesStrings = t("favorites");
  const favoritesCount = favorites.data?.total ?? null;
  const { width } = useWindowDimensions();
  const cardWidth = stripCardWidth(width);
  const programsCount = preparations.data?.length ?? null;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <SectionHead title={home.listHeading} />
        <ListTabs tab={tab} onChange={onTabChange} counts={{ universities: favoritesCount, programs: programsCount }} />
      </View>
      {/* Оборванная отправка комплекта видна на любой вкладке списка, как в вебе (#1341). */}
      <PendingPackagesLink />
      {tab === "universities" ? (
        favorites.data === undefined ? (
          <SheetCard>
            {favorites.status === "error" ? (
              <InlineAlert message={m(loadErrorKey(favorites.error))} retryLabel={m("gate.retry")} onRetry={() => void favorites.refetch()} testID="favorites-error" />
            ) : (
              <CardSkeleton label={`${favoritesStrings.title}. ${m("state.loading")}`} />
            )}
          </SheetCard>
        ) : favorites.data.items.length === 0 ? (
          <SheetCard>
            <EmptyBlock
              icon={Landmark}
              title={favoritesStrings.emptyTitle}
              body={favoritesStrings.emptyBody}
              action={<Button variant="ghost" label={favoritesStrings.emptyAction} onPress={() => go("/universities")} testID="favorites-open-catalog" style={SHEET_GHOST_BUTTON} />}
            />
          </SheetCard>
        ) : favoritesAll ? (
          <SheetCard>
            <FavoritesAll now={now} />
          </SheetCard>
        ) : (
          <View style={{ gap: 4 }}>
            <ScrollView
              horizontal
              accessibilityRole="list"
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={cardWidth + STRIP_GAP}
              snapToAlignment="start"
              testID="home-favorites"
              style={{ marginHorizontal: -16 }}
              contentContainerStyle={{ gap: STRIP_GAP, paddingHorizontal: 16, paddingVertical: 4 }}
            >
              {favorites.data.items.slice(0, HOME_FAVORITES_LIMIT).map((item, index) => (
                <FavoriteCard key={item.id} item={item} width={cardWidth} now={now} index={index} />
              ))}
            </ScrollView>
            {/* Всегда, когда в избранном что-то есть (веб: `total > 0`): полный список со сравнением. */}
            {favorites.data.total > 0 ? (
              <LinkButton
                label={home.favoritesAll}
                onPress={() => {
                  // Нажатая кнопка исчезает вместе с лентой, на её месте встаёт полный список, а фокус читалки сам не переходит:
                  // сообщаем о новом виде («Всё избранное. Сохранено: N»).
                  announce(`${home.favoritesAll}. ${format(favoritesStrings.savedCount, { count: String(favoritesCount ?? 0) })}`);
                  onFavoritesAll(true);
                }}
                testID="favorites-all"
              />
            ) : null}
          </View>
        )
      ) : (
        // Чтение одно на «Главную» и вкладку (наблюдатель стоит в HomeList): смена вкладки не перечитывает сбойный источник.
        <SheetCard>
          <ProgramsTab preparations={preparations} />
        </SheetCard>
      )}
    </View>
  );
}
