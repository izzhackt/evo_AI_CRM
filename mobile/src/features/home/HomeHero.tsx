// Шапка «Главной» в новом виде (вариант B «Живой EVO», одобрен владельцем 30.11.2026): фото столицы во всю ширину от самого
// верха экрана, под строкой состояния, с тёмным градиентом снизу (нет фото - ровная графитовая плашка). Сверху знак EVO и
// колокольчик (только у клиента с сопровождением: у approved ленты «Что нового» нет), внизу слева белым: приветствие,
// «страна · набор» (открывает смену страны вместо прежней кнопки), отсчёт до ближайшей даты крупным числом и белая пилюля
// текущего шага (открывает все шаги). Тексты те же, что у шапки веба (#1412, #1489): сверку держит
// src/domain/__tests__/home-web-parity.test.tsx. HeroWash, HeroPhotoLayer и HeroCredit берут и другие
// экраны (шапка пути JourneySection, карточка программы), поэтому их прежний вид по умолчанию не меняется.
import { Image } from "expo-image";
import { Check, ChevronDown, ChevronRight, ListOrdered } from "lucide-react-native";
import { useContext, useState, type ReactNode } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { homeDayMonth } from "@web/lib/portal/home-dates";
import { universityDateLabel } from "@web/lib/portal/universities";

import { countdownWhen, heroSub, type HomeCountdown } from "@/domain/home-model";
import { HERO_TOP_GAP, SHEET_OVERLAP, SHEET_RADIUS } from "@/features/home/sheet";
import { goStamped } from "@/features/portal/navigation";
import { creditSourceUrl } from "@/features/universities/credit";
import { creditLine } from "@/features/universities/parts";
import type { PhotoCreditView, PhotoUrls } from "@/features/universities/photos";
import { useLang } from "@/i18n/LangProvider";
import { NotificationBell } from "@/shell/NotificationBell";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { useReducedMotion } from "@/ui/a11y";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/** Появление фото шапки: короткий переход прозрачности. */
const PHOTO_FADE_MS = 150;

/** Ровная подложка под текстом на фото у шапки пути (`.pt-journey-head[data-hero] .pt-journey-photo::after`, ≤640 px). */
const PHOTO_SCRIM = "rgba(20,16,12,0.76)";

/**
 * Градиент шапки «Главной» по высоте (доля высоты, непрозрачность графита): сверху чуть темнее под строкой состояния и знаком
 * EVO, середина почти чистое фото, низ под белым текстом плотный - белое приветствие и отсчёт читаются и на светлом небе.
 */
const HERO_GRADIENT: readonly (readonly [number, number])[] = [
  [0, 0.5],
  [0.24, 0.12],
  [0.42, 0.42],
  [0.66, 0.8],
  [1, 0.92],
];

/**
 * Тёмная подложка под строкой состояния на фото шапки (QA 30.11.2026, D3): у верха прокрутки белые значки и часы читаются на любом
 * небе фото (на первых пунктах прокрутки это не так: `useHeroStatusBar.ts`, `ICONS_FLIP_AT`). Высота - безопасная зона сверху и ещё
 * `TOP_SCRIM_REACH`, дальше подложка прозрачна. Над значками (первые две трети строки) она держится плотной: на светлых облаках
 * Малайзии контраст белых значков был 3,0:1, а на самых ярких местах 2,1:1. К общему градиенту шапки (`HERO_GRADIENT`) она
 * добавляется сверху (цвет - токен `heroBg`, своих цветов нет).
 */
const TOP_SCRIM_REACH = 24;
const TOP_SCRIM: readonly (readonly [number, number])[] = [
  [0, 0.5],
  [0.5, 0.42],
  [0.8, 0.12],
  [1, 0],
];

/** Высота шапки «Главной» вместе с краем, на который заходит лист (макет: около 360 pt); крупный шрифт её растит. */
const HERO_HEIGHT = 380;
/** Знак EVO на тёмном: высота 30 pt, пропорции файла 1843 x 842. */
const LOGO_HEIGHT = 30;
const LOGO_RATIO = 1843 / 842;
const EVO_LOGO_ON_DARK = require("../../../assets/images/evo-logo-on-dark.png");

/** Приветствие (макет: 24 pt жирным) и число отсчёта (около 72 pt). */
const GREETING_SIZE = 24;
const BIG_NUMBER = 72;
/** Строка «дней до 19 дек.» рядом с числом: 22 pt жирным. */
const COUNT_LINE = 22;
/** Во сколько раз системный шрифт может увеличить число и слово отсчёта. */
const BIG_MAX_SCALE = 1.2;
/**
 * Ширина, с которой подпись отсчёта («дней до 25 сент.» и дело) остаётся рядом с числом или словом; уже - переносится строкой
 * ниже. Красная плашка «Просрочено» занимает почти половину шапки: рядом с ней название дела обрезалось бы, поэтому плашка
 * стоит на своей строке, а дата и дело идут под ней; число дней («24») и слова без плашки остаются в одной строке с подписью.
 */
const COUNT_TEXT_BASIS = 180;
/** Приветствие занимает не больше двух строк: дальше шрифт ужимается (не мельче 60%), а слово не рвётся посреди. */
const GREETING_LINES = 2;
const GREETING_MIN_SCALE = 0.6;
/** Пилюля текущего шага: высота 48, скругление 24 (макет). */
const PILL_HEIGHT = 48;

export type HeroContentProps = Readonly<{
  displayName: string;
  /** Страна поступления («Малайзия»); `null` - не выбрана. */
  studyCountry: string | null;
  /** Подпись набора пути страны («Набор на сентябрь 2027 года»); `null` - пути нет. */
  intake: string | null;
  /** Ближайшая дата из «Ближайших дат»; `null` - в ближайшие 60 дней дат нет. */
  countdown: HomeCountdown | null;
  /** «Страна · набор» открывает смену страны (вместо прежней кнопки «Сменить страну»); без этого строка - просто текст. */
  country?: Readonly<{ open: boolean; onPress: () => void }> | null;
}>;

/** Приветствие (единственный заголовок «Главной»), «страна · набор» и отсчёт до ближайшей даты: белым на фото или плашке. */
export function HeroContent({ displayName, studyCountry, intake, countdown, country = null }: HeroContentProps) {
  const { lang, t, format } = useLang();
  const { tokens } = useTheme();
  const home = t("home");
  const timeline = t("timeline");
  const sub = heroSub({ studyCountry, intake, home });
  const when = countdown ? countdownWhen(countdown, lang, home) : null;
  const ink = tokens.heroInk;
  // «Сегодня», «Завтра» и «Просрочено» стоят на месте числа и мельче: у числа `when.word` - единица («дней до»), у слова он пуст.
  const bigIsWord = when !== null && !when.word;
  const bigSize = bigIsWord ? tokens.sizeDisplay : BIG_NUMBER;
  // Запас до цели нажатия 44 вокруг одной строки «страна · набор» (вторичный текст: 15 pt, интерлиньяж 1.45).
  const subPad = Math.max(0, (MIN_TARGET - tokens.sizeSecondary * tokens.leading) / 2);
  const subText = sub ? (
    <Text variant="secondary" testID="hero-sub" style={{ flexShrink: 1, color: ink, fontFamily: sansFont("medium") }}>
      {sub}
    </Text>
  ) : null;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 4 }}>
        {/* Два ряда, дальше шрифт ужимается: при крупном шрифте системы длинное слово («Сопровождаемый») не рвётся посреди. */}
        <Text
          variant="display"
          maxFontSizeMultiplier={1.2}
          numberOfLines={GREETING_LINES}
          adjustsFontSizeToFit
          minimumFontScale={GREETING_MIN_SCALE}
          accessibilityRole="header"
          style={{ color: ink, fontFamily: sansFont("bold"), fontSize: GREETING_SIZE, lineHeight: GREETING_SIZE * 1.2, letterSpacing: -0.02 * GREETING_SIZE }}
        >
          {format(home.greeting, { name: displayName })}
        </Text>
        {country ? (
          // Строка «Китай · набор на …» с ⌄ открывает выбор страны под шапкой. Цель нажатия 44, а строка стоит так же плотно под
          // приветствием: запас по высоте съедают отрицательные поля. Запас - отступы вокруг текста, а не высота строки: строка,
          // перенесённая на вторую (кыргызский «… кабыл алуу», крупный шрифт), растёт вниз и не наезжает на приветствие (QA
          // 30.11.2026). У «Пока не решил» строки страны нет: на её месте «Сменить страну», иначе сменить страну было бы негде.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sub ? `${sub}. ${timeline.changeCountry}` : timeline.changeCountry}
            accessibilityState={{ expanded: country.open }}
            onPress={country.onPress}
            testID="change-country"
            style={({ pressed }) => ({ alignSelf: "flex-start", maxWidth: "100%", minHeight: MIN_TARGET, paddingVertical: subPad, marginVertical: -8, flexDirection: "row", alignItems: "center", gap: 4, opacity: pressed ? 0.8 : 1 })}
          >
            {subText ?? (
              <Text variant="secondary" style={{ flexShrink: 1, color: ink, fontFamily: sansFont("medium") }}>
                {timeline.changeCountry}
              </Text>
            )}
            <ChevronDown size={18} strokeWidth={2} color={ink} />
          </Pressable>
        ) : (
          subText
        )}
      </View>
      {countdown && when ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={format(home.heroCountdownAria, {
            when: when.word ? `${when.big} ${when.word}` : when.big,
            title: countdown.title,
            date: universityDateLabel(countdown.day, lang),
          })}
          onPress={() => goStamped(countdown.href)}
          testID="hero-countdown"
          // Строка переносится: при крупном шрифте системы и в кыргызском («Мөөнөтү өттү») подпись уходит под число, а не
          // сжимается в узкий столбец.
          style={({ pressed }) => ({ minHeight: MIN_TARGET, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4, opacity: pressed ? 0.8 : 1 })}
        >
          <View
            testID="hero-countdown-big"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={countdown.overdue ? { paddingHorizontal: 12, paddingVertical: 4, borderRadius: tokens.radiusItem, backgroundColor: tokens.brandRed } : undefined}
          >
            <Text
              // Число и слово растут вместе со шрифтом системы не больше, чем приветствие: читалка и так слышит всю фразу (метка).
              maxFontSizeMultiplier={BIG_MAX_SCALE}
              style={{
                color: ink,
                fontFamily: sansFont("bold"),
                fontSize: bigSize,
                // Слову (кириллица с выносными «р», «у», «д») нужен запас снизу, числу нет.
                lineHeight: bigIsWord ? bigSize * 1.2 : bigSize * 1.05,
                fontVariant: ["tabular-nums"],
                letterSpacing: -0.03 * bigSize,
              }}
            >
              {when.big}
            </Text>
          </View>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: COUNT_TEXT_BASIS, minWidth: 0, gap: 2 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="hero-countdown-text">
            <Text maxFontSizeMultiplier={1.3} style={{ color: ink, fontFamily: sansFont("bold"), fontSize: COUNT_LINE, lineHeight: COUNT_LINE * 1.2, fontVariant: ["tabular-nums"] }}>
              {when.word ? format(home.heroCountdownLine, { word: when.word, date: homeDayMonth(countdown.day, lang) }) : homeDayMonth(countdown.day, lang)}
            </Text>
            <Text variant="secondary" numberOfLines={2} style={{ color: ink }}>
              {countdown.title}
            </Text>
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Красные пятна на графитовой плашке (`--pt-hero-wash`): два эллиптических радиальных градиента, как в веб-CSS
 *   radial-gradient(55% 150% at 100% 0%, rgb(215 2 23 / 0.38), transparent 70%),
 *   radial-gradient(45% 120% at 0% 100%, rgb(215 2 23 / 0.16), transparent 72%).
 * Рисует react-native-svg (он уже в сборке): viewBox 100x100 растянут на плашку (`preserveAspectRatio="none"`), поэтому
 * радиусы в процентах ширины и высоты те же, что у CSS. Берут шапка пути и карточка программы; у «Главной» плашка ровная.
 */
export function HeroWash() {
  const { tokens } = useTheme();
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
      testID="hero-wash"
    >
      <Defs>
        <RadialGradient id="heroWashA" cx={100} cy={0} rx={55} ry={150} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={tokens.brandRed} stopOpacity={0.38} />
          <Stop offset="0.7" stopColor={tokens.brandRed} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="heroWashB" cx={0} cy={100} rx={45} ry={120} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={tokens.brandRed} stopOpacity={0.16} />
          <Stop offset="0.72" stopColor={tokens.brandRed} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x={0} y={0} width={100} height={100} fill="url(#heroWashA)" />
      <Rect x={0} y={0} width={100} height={100} fill="url(#heroWashB)" />
    </Svg>
  );
}

/** Тёмный градиент по высоте шапки «Главной» (HERO_GRADIENT): графит токена, без своих цветов. */
function HeroGradient() {
  const { tokens } = useTheme();
  return (
    <Svg width="100%" height="100%" viewBox="0 0 1 1" preserveAspectRatio="none" pointerEvents="none" style={StyleSheet.absoluteFill} testID="hero-gradient">
      <Defs>
        <LinearGradient id="homeHeroScrim" x1={0} y1={0} x2={0} y2={1}>
          {HERO_GRADIENT.map(([offset, opacity]) => (
            <Stop key={offset} offset={offset} stopColor={tokens.heroBg} stopOpacity={opacity} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={1} height={1} fill="url(#homeHeroScrim)" />
    </Svg>
  );
}

/** Подложка под строкой состояния (`TOP_SCRIM`): отдельный слой высотой в безопасную зону сверху плюс запас, лежит над фото. */
function HeroTopScrim() {
  const { tokens } = useTheme();
  // Без SafeAreaProvider (тесты частей) отступа нет, а не ошибка.
  const insetTop = useContext(SafeAreaInsetsContext)?.top ?? 0;
  return (
    <Svg width="100%" height={insetTop + TOP_SCRIM_REACH} viewBox="0 0 1 1" preserveAspectRatio="none" pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0 }} testID="hero-top-scrim">
      <Defs>
        <LinearGradient id="homeHeroTopScrim" x1={0} y1={0} x2={0} y2={1}>
          {TOP_SCRIM.map(([offset, opacity]) => (
            <Stop key={offset} offset={offset} stopColor={tokens.heroBg} stopOpacity={opacity} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={1} height={1} fill="url(#homeHeroTopScrim)" />
    </Svg>
  );
}

/**
 * Фото на всю шапку под тёмной подложкой: ровной (шапка пути) или градиентом снизу (`scrim="bottom"`, «Главная»). Копия нужной
 * ширины, при отказе оригинал, при отказе обоих `onFailed`: шапка остаётся плашкой, «©» не к чему.
 */
export function HeroPhotoLayer({ urls, local, onFailed, scrim = "flat" }: { urls: PhotoUrls; local?: number; onFailed: () => void; scrim?: "flat" | "bottom" }) {
  const reduced = useReducedMotion();
  const [stage, setStage] = useState<"sized" | "original">("sized");
  const uri = stage === "sized" ? (urls.sized ?? urls.original) : urls.original;
  return (
    <>
      <Image
        source={local ?? { uri }}
        testID="hero-photo"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        contentFit="cover"
        // Плавное появление фото - движение: «Уменьшить движение» в системе его выключает (веб: `prefers-reduced-motion`).
        transition={reduced ? 0 : PHOTO_FADE_MS}
        onError={() => (local === undefined && stage === "sized" && urls.sized ? setStage("original") : onFailed())}
        style={StyleSheet.absoluteFill}
      />
      {scrim === "bottom" ? (
        <>
          <HeroGradient />
          <HeroTopScrim />
        </>
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: PHOTO_SCRIM }]} />
      )}
    </>
  );
}

/**
 * «©» в нижнем углу шапки: автор, источник и лицензия по нажатию (PhotoRights, веб). Подпись, раскрытая по нажатию, стоит в
 * потоке шапки под её содержимым, а не всплывает поверх (QA 25.11.2026: поверх кнопок она ложилась). Компонент стоит последним в
 * колонке содержимого; `corner` - где кнопка в этой колонке (у шапки пути - в запасе под кнопками, у «Главной» - рядом с пилюлей).
 */
export function HeroCredit({ credit, corner = { right: 2, bottom: 6 } }: { credit: PhotoCreditView; corner?: Readonly<{ right: number; bottom: number }> }) {
  const { t, m } = useLang();
  const { tokens } = useTheme();
  const strings = t("universities");
  const [shown, setShown] = useState(false);
  // Ссылка открывает внешний сайт: только безопасный https-адрес, а у фото мест ещё и хост названного источника (как в панели «©»).
  const link = creditSourceUrl(credit);
  // Правый край подписи на одной линии с кружком «©»: колонка содержимого отступает на 16, кружок - на 10.
  const panel = { alignSelf: "flex-end", marginRight: -6, maxWidth: 260, minHeight: MIN_TARGET, justifyContent: "center", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, backgroundColor: "rgba(20,16,12,0.86)" } as const;
  return (
    <>
      {shown ? (
        link === null ? (
          <View testID="hero-credit-text" style={panel}>
            <Text variant="caption" style={{ color: tokens.heroInk }}>
              {creditLine(credit, strings)}
            </Text>
          </View>
        ) : (
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(link).catch(() => undefined)} testID="hero-credit-text" style={panel}>
            <Text variant="caption" style={{ color: tokens.heroInk, textDecorationLine: "underline" }}>
              {creditLine(credit, strings)}
            </Text>
          </Pressable>
        )
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={shown ? m("uni.creditHide") : strings.photoRights}
        accessibilityState={{ expanded: shown }}
        onPress={() => setShown((value) => !value)}
        testID="hero-credit"
        style={{ position: "absolute", right: corner.right, bottom: corner.bottom, width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" }}
      >
        <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: shown ? "rgba(20,16,12,0.86)" : "rgba(20,16,12,0.55)" }}>
          <Text variant="secondary" style={{ color: tokens.heroInk, lineHeight: 16 }}>
            ©
          </Text>
        </View>
      </Pressable>
    </>
  );
}

/**
 * Фото шапки: адреса копий (`geographyPhotoUrls`) и подпись автора по «©». `local` - кадр из сборки приложения (кампус для Китая,
 * `campus-photo.ts`): тогда `urls.original` - только его ключ для «не загрузилось».
 */
export type HeroPhoto = Readonly<{ urls: PhotoUrls; credit: PhotoCreditView; local?: number }>;

/**
 * Что стоит на белой пилюле: текущий шаг пути («2 из 8» и название), «Поступление завершено» или, пока прогресса нет (дела на
 * сопровождении нет), «Все шаги». Нажатие открывает все шаги пути под шапкой.
 */
export type HeroStep =
  | Readonly<{ kind: "step"; n: number; total: number; title: string; next: string | null }>
  | Readonly<{ kind: "complete" }>
  | Readonly<{ kind: "all" }>;

function StepPill({ step, open, onPress }: { step: HeroStep; open: boolean; onPress: () => void }) {
  const { t, m, format } = useLang();
  const { tokens } = useTheme();
  const home = t("home");
  const timeline = t("timeline");
  // Пилюля белая в обеих темах (как шапка), текст и кружок графитовые.
  const ink = tokens.heroBg;
  let chip: ReactNode;
  let title: string;
  let label: string;
  let testID: string;
  if (step.kind === "step") {
    chip = (
      <Text variant="caption" bold maxFontSizeMultiplier={1.4} style={{ color: tokens.heroInk, fontVariant: ["tabular-nums"] }}>
        {format(m("home.stepCount"), { n: String(step.n), total: String(step.total) })}
      </Text>
    );
    title = step.title;
    // Читалка слышит то же, что строка шага веба: название, «Шаг N из M» и «дальше — …».
    label = `${step.title}. ${format(home.stripStep, { n: String(step.n), total: String(step.total) })}${step.next ? `, ${format(home.stripNext, { title: step.next })}` : ""}`;
    testID = "journey-now";
  } else if (step.kind === "complete") {
    chip = <Check size={18} strokeWidth={2.25} color={tokens.heroInk} />;
    title = home.stripDone;
    label = `${home.stripDone}. ${timeline.showSteps}`;
    testID = "journey-complete";
  } else {
    chip = <ListOrdered size={18} strokeWidth={2} color={tokens.heroInk} />;
    title = timeline.showSteps;
    label = timeline.showSteps;
    testID = "journey-all";
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        maxWidth: "100%",
        minHeight: PILL_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingLeft: 6,
        paddingRight: 12,
        paddingVertical: 6,
        borderRadius: PILL_HEIGHT / 2,
        backgroundColor: tokens.heroInk,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID="journey-chip"
        style={{ minWidth: 36, height: 36, paddingHorizontal: 10, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: ink }}
      >
        {chip}
      </View>
      <Text variant="secondary" numberOfLines={2} testID="journey-title" style={{ flexShrink: 1, color: ink, fontFamily: sansFont("semibold") }}>
        {title}
      </Text>
      <ChevronRight size={18} strokeWidth={2} color={ink} />
    </Pressable>
  );
}

/**
 * Шапка «Главной» (новый вид). Экран ставит её первым блоком за своими полями: от самого верха (под строкой состояния) и во
 * всю ширину; лист с карточками заходит на её низ (SHEET_OVERLAP), поэтому содержимое кончается выше на этот запас.
 *
 * Слои лежат в постоянных обёртках, а не прямо в шапке: фото, пилюля и «©» приходят позже первой отрисовки, и вставка нового
 * вида между уже смонтированными на iPhone ложилась в нативном дереве на чужое место (Fabric: «Attempt to unmount a view which
 * has a different index» в отладочной сборке, фото под соседним слоем). Обёртки смонтированы всегда и стоят в одном порядке.
 */
export function HomeHero({
  content,
  bell,
  photo,
  onPhotoFailed,
  step,
  stepsOpen,
  onStep,
  pathHeading,
}: {
  content: HeroContentProps;
  /** Колокольчик «Что нового» справа от знака EVO: только у клиента с сопровождением (у approved ленты нет, как у прежней верхней полосы). */
  bell: boolean;
  /** Фото столицы выбранной страны (уже без того, что не загрузилось); `null` - ровная плашка. */
  photo: HeroPhoto | null;
  onPhotoFailed: (original: string) => void;
  /** Пилюля пути; `null` - пути нет (страна не выбрана). */
  step: HeroStep | null;
  /** Раскрыты ли все шаги под шапкой. */
  stepsOpen: boolean;
  onStep: () => void;
  /** Заголовок пути для читалки («Путь поступления: Китай»), скрытый: на экране его заменяет пилюля. */
  pathHeading: string | null;
}) {
  const { tokens } = useTheme();
  // Без SafeAreaProvider (тесты частей) отступа нет, а не ошибка.
  const insetTop = useContext(SafeAreaInsetsContext)?.top ?? 0;
  return (
    <View testID="home-hero" style={{ minHeight: HERO_HEIGHT, overflow: "hidden", backgroundColor: tokens.heroBg }}>
      <View testID="hero-photo-layer" pointerEvents="none" style={StyleSheet.absoluteFill}>
        {photo ? <HeroPhotoLayer key={photo.urls.original} urls={photo.urls} local={photo.local} onFailed={() => onPhotoFailed(photo.urls.original)} scrim="bottom" /> : null}
      </View>
      <View testID="hero-content" collapsable={false} style={{ flexGrow: 1, paddingTop: insetTop + HERO_TOP_GAP, paddingHorizontal: 16, paddingBottom: SHEET_OVERLAP + 18 }}>
        <View style={{ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Image
            source={EVO_LOGO_ON_DARK}
            contentFit="contain"
            testID="hero-logo"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ width: Math.round(LOGO_HEIGHT * LOGO_RATIO), height: LOGO_HEIGHT }}
          />
          {/* Без колокольчика строка той же высоты (44): знак EVO и текст ниже не сдвигаются. */}
          {bell ? (
            <View testID="hero-bell" style={{ width: MIN_TARGET, height: MIN_TARGET, borderRadius: MIN_TARGET / 2, backgroundColor: tokens.surface }}>
              <NotificationBell />
            </View>
          ) : null}
        </View>
        {/* Запас между верхней строкой и текстом растягивается: текст стоит внизу шапки, слева. */}
        <View style={{ flexGrow: 1, minHeight: 28 }} />
        <View testID="hero-text" collapsable={false}>
          {/* Приветствие первым, за ним скрытый заголовок пути (веб: h1 приветствия, затем h2 пути). */}
          <View collapsable={false}>
            <HeroContent {...content} />
            {pathHeading ? (
              <Text accessibilityRole="header" testID="journey-heading" style={{ position: "absolute", left: 0, bottom: 0, width: 1, height: 1, overflow: "hidden", color: "transparent" }}>
                {pathHeading}
              </Text>
            ) : null}
          </View>
          {/* Пилюля не шире колонки без кружка «©» справа: подпись фото не ложится на неё. */}
          <View collapsable={false} style={{ paddingTop: step ? 14 : 0, paddingRight: photo ? MIN_TARGET : 0 }}>
            {step ? <StepPill step={step} open={stepsOpen} onPress={onStep} /> : null}
          </View>
          {photo ? <HeroCredit credit={photo.credit} corner={{ right: -10, bottom: step ? 2 : 0 }} /> : null}
        </View>
      </View>
      {/* Скруглённый верх листа: лист цвета страницы заходит на низ фото, карточки «Главной» начинаются на нём. */}
      <View
        testID="home-sheet-edge"
        pointerEvents="none"
        style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: SHEET_OVERLAP, borderTopLeftRadius: SHEET_RADIUS, borderTopRightRadius: SHEET_RADIUS, backgroundColor: tokens.bg }}
      />
    </View>
  );
}
