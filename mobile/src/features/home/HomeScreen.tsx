// Главная: единственный домашний экран (#1355, веб HomeView.tsx на /portal; отдельного «Поступления» больше нет).
// Новый вид (вариант B «Живой EVO», одобрен владельцем 30.11.2026): сверху шапка на фото столицы страны во всю ширину, от самого
// верха экрана (HomeHero: знак EVO, колокольчик у assisted, приветствие, «страна · набор», отсчёт и белая пилюля шага); пока страны
// нет - графитовая плашка и выбор страны. Ниже лист со скруглённым верхом, который заходит на фото, и на нём блоки из
// domain/home-model.ts: задача EVO, «Что сделать сейчас» (у approved «Ваша анкета»), «Мой список» (вузы лентой и программы),
// даты (дела, программы, избранное, CSCA), «Что нового» (assisted), CSCA (Китай); блоки входят по очереди. Пилюля шага
// открывает весь «Путь поступления» карточкой первой на листе (JourneyBody), строка «страна · набор» - выбор страны.
// Все блоки - прямые блоки списка ScrollView: их места (onLayout) - места в прокрутке, к ним ведут ссылки и пилюля.
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { ChevronUp } from "lucide-react-native";
import { useCallback, useContext, useEffect, useRef, useState, type ReactElement } from "react";
import { AccessibilityInfo, BackHandler, Pressable, View, type LayoutChangeEvent } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { cscaAvailableFor, cscaHomeDates, selectCscaHomeCard } from "@web/lib/portal/csca-home-card";
import { selectStudentJourney } from "@web/lib/portal/student-journey";
import { timelineVideoHrefs } from "@web/lib/portal/timeline-video-routes";
import { isStudyCountryCode, studyCountryName } from "@web/lib/study-countries";

import { HOME_FAVORITES_LIMIT, collectHomeDates, homeCountdown, homeParams, homeSlots, homeToday, showCountryChoice, type HomeListTab, type HomeSlotId } from "@/domain/home-model";
import { usePortalApi } from "@/api/PortalApi";
import { useCountryChoice, useCscaHome, useFavorites, useHomeApplication, useOverview, usePreparations, useRefetchOnFocus, useTimelineVideos } from "@/api/queries";
import { JourneyBody, useJourney, type Journey } from "@/features/admission/JourneySection";
import { ApplicationCard, CaseCard, CscaCard, DatesCard, EvoTaskCard } from "@/features/home/HomeCards";
import { campusHeroPhoto } from "@/features/home/campus-photo";
import { capitalGeographyPhoto } from "@/features/home/capital-photo";
import { HomeHero, type HeroStep } from "@/features/home/HomeHero";
import { HomeList } from "@/features/home/HomeList";
import { SHEET_OVERLAP, SheetCard, sheetCardStyle } from "@/features/home/sheet";
import { StatusBarBacking } from "@/features/home/StatusBarBacking";
import { useHeroStatusBar } from "@/features/home/useHeroStatusBar";
import { useHomeNow } from "@/features/home/useHomeNow";
import { CountryChoiceCard, CountryPicker } from "@/features/portal/CountryChoiceCard";
import { loadOf } from "@/features/portal/load";
import { useUniversityIndex } from "@/features/universities/hooks";
import { geographyUrls, usePhotoPixels } from "@/features/universities/parts";
import { geographyPhotoCredit } from "@/features/universities/photos";
import { useLang } from "@/i18n/LangProvider";
import { useFocusEffect } from "@/lib/focus";
import { useTopNoticeShown } from "@/shell/top-chrome";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { useReducedMotion } from "@/ui/a11y";
import { CardSkeleton, MIN_TARGET } from "@/ui/CardParts";
import { Enter } from "@/ui/motion";
import { Screen, type ScrollTarget } from "@/ui/Screen";
import { Text } from "@/ui/Text";

/** Промежуток между блоками листа. */
const BLOCK_GAP = 24;
/** Первый блок листа: на 16 ниже его скруглённого верха, который заходит на фото на SHEET_OVERLAP. */
const FIRST_GAP = 16 - SHEET_OVERLAP;

/**
 * Порядок входа блоков (веб, 18.11.2026): дело, даты, список, CSCA - с шагом `stagger`; по слоту, а не по месту на экране,
 * как в CSS. Задача команды EVO стоит вне колонок и не входит. Блока «Что нового» нет: ту же ленту открывает колокольчик.
 */
const SLOT_ENTER: Readonly<Record<HomeSlotId, number | null>> = { evo: null, case: 0, dates: 1, list: 2, csca: 3 };

/** Что стоит на пилюле шапки: текущий шаг, «Поступление завершено» или, без прогресса, «Все шаги»; пути нет - пилюли нет. */
function heroStep(journey: Journey): HeroStep | null {
  if (!journey.view) return null;
  const strip = journey.strip;
  if (strip === null) return { kind: "all" };
  return strip.kind === "step" ? { kind: "step", n: strip.n, total: strip.total, title: strip.title, next: strip.nextTitle } : { kind: "complete" };
}

/**
 * Весь «Путь поступления» карточкой листа: название пути и «Свернуть», под ними шаги (JourneyBody). Шаги сообщают своё место
 * от верха карточки, а прокрутке к текущему шагу нужно место в списке экрана: к нему прибавляется место самой карточки.
 */
function PathCard({ journey, assisted, title, marginTop, onLayout }: { journey: Journey; assisted: boolean; title: string; marginTop: number; onLayout: (y: number) => void }) {
  const { t } = useLang();
  const { tokens, scheme } = useTheme();
  const timeline = t("timeline");
  const cardY = useRef(0);
  const bodyY = useRef(0);
  // Место шагов в списке экрана - место карточки и место шагов в ней; какое из двух событий раскладки придёт первым, неизвестно.
  const placed: Journey = {
    ...journey,
    onBodyLayout: (y: number) => {
      bodyY.current = y;
      journey.onBodyLayout(cardY.current + y);
    },
  };
  return (
    <View
      testID="journey"
      onLayout={(event: LayoutChangeEvent) => {
        cardY.current = event.nativeEvent.layout.y;
        journey.onBodyLayout(cardY.current + bodyY.current);
        onLayout(cardY.current);
      }}
      // Карточка - прямой блок списка экрана (без обёртки): её `y` - место в прокрутке, к нему ведут пилюля и «Свернуть».
      style={[sheetCardStyle(tokens, scheme), { marginTop, overflow: "hidden" }]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingLeft: 16, paddingRight: 6, paddingTop: 10 }}>
        <Text variant="body" style={{ flex: 1, fontFamily: sansFont("bold") }} testID="journey-card-title">
          {title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: true }}
          accessibilityLabel={timeline.hideSteps}
          onPress={journey.toggleFold}
          testID="journey-fold"
          style={({ pressed }) => ({ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, opacity: pressed ? 0.7 : 1 })}
        >
          <Text variant="secondary" bold>
            {timeline.hideSteps}
          </Text>
          <ChevronUp size={18} strokeWidth={1.75} color={tokens.text2} />
        </Pressable>
      </View>
      {/* Рамку и тень шагов даёт карточка: у самих шагов своей рамки и тени нет. */}
      <JourneyBody
        journey={placed}
        edge="only"
        assisted={assisted}
        style={{ borderLeftWidth: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomWidth: 0, borderRadius: 0, boxShadow: undefined, paddingTop: 4 }}
      />
    </View>
  );
}

export function HomeScreen() {
  const { lang, m, t, format } = useLang();
  const { scheme } = useTheme();
  const { tier, displayName, userKey, portalBaseUrl } = usePortalApi();
  const client = useQueryClient();
  const assisted = tier === "assisted";
  useRefetchOnFocus();
  const overview = useOverview();
  const favorites = useFavorites();
  // Те же чтения, что у «Моего списка» (один запрос на ключ): сроки своих программ идут в «Ближайшие даты».
  const preparations = usePreparations();
  const application = useHomeApplication();
  const homeItems = favorites.data?.items.slice(0, HOME_FAVORITES_LIMIT) ?? null;
  const choice = useCountryChoice();
  const choiceData = choice.data ?? null;
  const cscaVisible = cscaAvailableFor(choiceData);
  const csca = useCscaHome(cscaVisible);
  const timelineVideos = useTimelineVideos();
  // Индекс каталога грузится в начале сессии (UniversityIndexWarmup): здесь он только читается ради фото столицы.
  const { index } = useUniversityIndex();
  const photoPixels = usePhotoPixels();
  const [refreshing, setRefreshing] = useState(false);
  const reducedMotion = useReducedMotion();

  // Шапка - тёмное фото под строкой состояния: у верха прокрутки она под значками, и они светлые; шапка пошла под строку состояния -
  // под ней проявляется подложка цвета страницы, и значки цвета темы; уход с вкладки возвращает цвет темы. Пока вверху стоит карточка
  // сбоя опроса, строка состояния на её фоне, а не на фото. Без SafeAreaProvider (тесты частей) отступа нет, а не ошибка.
  const insetTop = useContext(SafeAreaInsetsContext)?.top ?? 0;
  const noticeShown = useTopNoticeShown();
  const statusBar = useHeroStatusBar({ scheme, insetTop, covered: noticeShown });

  // Вкладка «Мой список» и раскрытый путь: из ссылок (`?list=programs`, `?path=open`, в том числе из старого /overview)
  // и из нажатий на самом экране.
  const params = homeParams(useLocalSearchParams<{ list?: string; path?: string; at?: string }>());
  const [listTab, setListTab] = useState<HomeListTab>(params.listTab ?? "universities");
  // «Всё избранное» (полный список со сравнением): веб `?all=1#list`; вкладка «Вузы» и ссылка на список возвращают ленту.
  const [favoritesAll, setFavoritesAll] = useState(false);
  const [pathOpen, setPathOpen] = useState(params.openPath);
  // Каждый запрос «раскрыть путь» (ссылка с новой меткой `at`) - новая метка для JourneySection.
  const [unfoldStamp, setUnfoldStamp] = useState(params.openPath ? params.stamp : "");
  const scroller = useRef<ScrollTarget>(null);
  // Где сейчас верх окна (по событиям прокрутки): «Свернуть» возвращает к карточке пути, только если экран ниже неё.
  const scrollY = useRef(0);
  const offsets = useRef<Partial<Record<"list" | "path", number>>>({});
  // Прокрутка к блоку и к текущему шагу плавная, а при «Уменьшить движение» мгновенная (веб: `behavior: "auto"` при `prefers-reduced-motion`).
  const scrollToY = useCallback((y: number) => scroller.current?.scrollTo({ y: Math.max(0, y), animated: !reducedMotion }), [reducedMotion]);
  const scrollTo = useCallback(
    (slot: "list" | "path") => {
      const y = offsets.current[slot];
      if (y !== undefined) scrollToY(y);
    },
    [scrollToY],
  );
  const [pending, setPending] = useState<"list" | "path" | null>(params.listTab ? "list" : params.openPath ? "path" : null);
  // Новая ссылка на уже открытую «Главную» (смена параметров или метки `at`): состояние подстраивается прямо при
  // рендере, без эффекта (react-hooks/set-state-in-effect).
  const linkKey = `${params.listTab ?? ""}|${params.openPath}|${params.stamp}`;
  const [seenLink, setSeenLink] = useState(linkKey);
  if (seenLink !== linkKey) {
    setSeenLink(linkKey);
    if (params.listTab) {
      setListTab(params.listTab);
      setFavoritesAll(false);
      setPending("list");
    } else if (params.openPath) {
      setPathOpen(true);
      setUnfoldStamp(params.stamp);
      setPending("path");
    }
  }
  // Избранное опустело (последний вуз убран из полного списка): ленты и кнопки больше нет, прежнее «открыто» не остаётся.
  if (favoritesAll && favorites.data?.total === 0) setFavoritesAll(false);
  // Android: «Назад» при открытом полном списке избранного закрывает его (Главная - первая вкладка: без этого «Назад» вышло бы из
  // приложения). Обработчик живёт, только пока вкладка в фокусе и список открыт, и снимается при уходе: чужой экран «Назад» не
  // перехватывает. На iPhone обработчик ничего не делает: назад - нажатие на уже выбранную вкладку «Вузы» (у веба то же).
  useFocusEffect(
    useCallback(() => {
      if (!favoritesAll) return undefined;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        setFavoritesAll(false);
        return true;
      });
      return () => subscription.remove();
    }, [favoritesAll]),
  );

  // Время сервера, которое не застывает: пересчитывается в полночь по Бишкеку, в час срока ближайшего дела, при возврате в приложение
  // и на вкладку (раньше `new Date()` при каждой отрисовке: после ночи в фоне «Сегодня» и «Завтра» оставались вчерашними).
  const now = useHomeNow((overview.data?.studentActions ?? []).map((action) => action.dueAt));
  const home = t("home");
  const admission = t("admission");
  const timeline = t("timeline");

  // Прогресс по этапу дела: только у assisted и только когда обзор прочитан.
  const stage = !assisted ? null : overview.data !== undefined ? (overview.data?.operationalStage ?? null) : undefined;
  const journey = selectStudentJourney({
    country: choiceData?.country ?? null, stage, boardStage: assisted ? (overview.data?.boardStage ?? null) : null, locale: lang, now,
    // Видео пути (390): страница плеера сайта по адресу с portalBaseUrl, открывается в браузере; не опубликован - ссылки нет.
    videos: timelineVideoHrefs(timelineVideos.data ?? [], lang, portalBaseUrl),
  });
  const journeyState = useJourney({
    view: journey.view,
    progress: journey.progress,
    stage: assisted ? (overview.data?.operationalStage ?? null) : null,
    initiallyUnfolded: pathOpen,
    unfoldStamp,
    scrollTo: scrollToY,
    // Свернули путь, стоя глубоко в нём: к верху карточки пути сразу, без анимации (место карточки известно после её раскладки).
    // Экран на карточке или выше неё не двигаем: иначе «Свернуть» у верха сдвигало бы страницу.
    scrollToCard: () => {
      const y = offsets.current.path;
      if (y !== undefined && scrollY.current > y) scroller.current?.scrollTo({ y: Math.max(0, y), animated: false });
    },
  });
  // Потянуть вниз перечитывает источники и даёт фото шапки, которое не загрузилось, ещё одну попытку (веб: перезагрузка страницы).
  const { failedPhoto, setFailedPhoto, pickerOpen, setPickerOpen } = journeyState;
  const refresh = useCallback(async () => {
    setRefreshing(true);
    setFailedPhoto(null);
    try {
      await client.refetchQueries({ queryKey: ["portal", userKey], type: "active" });
    } finally {
      setRefreshing(false);
    }
  }, [client, userKey, setFailedPhoto]);
  const country = choiceData?.country ?? null;
  const studyCountry = country !== null && isStudyCountryCode(country) ? studyCountryName(country, lang) : null;
  const cscaCard = selectCscaHomeCard({ choice: choiceData, home: csca.data ?? null, locale: lang, cscaStrings: t("csca"), homeStrings: home });
  const evoAction = overview.data?.evoAction ?? null;
  const slots = homeSlots({ tier, hasJourney: journey.view !== null, hasCsca: cscaVisible, hasEvoTask: assisted && evoAction !== null });
  const choiceLoad = loadOf(choice, m);

  const dated = collectHomeDates({
    overview: overview.data ?? null,
    favorites: homeItems,
    preparations: preparations.data ?? null,
    csca: cscaHomeDates({ choice: choiceData, home: csca.data ?? null, homeStrings: home }),
    admission,
    home,
    now,
  });
  const countdown = homeCountdown({ overview: overview.data ?? null, dated, now, admission });
  // Фото столицы выбранной страны: нет индекса, столицы или фото (или оно не загрузилось) - шапка на графитовой плашке.
  const capital = journey.view ? capitalGeographyPhoto(index, country) : null;
  const capitalUrls = capital ? geographyUrls(capital, photoPixels) : null;
  // Китай - кадр кампуса из сборки (макет B); не загрузился - фото столицы, как у остальных стран.
  const campus = journey.view ? campusHeroPhoto(country) : null;
  const capitalPhoto = capital && capitalUrls && failedPhoto !== capitalUrls.original ? { urls: capitalUrls, credit: geographyPhotoCredit(capital) } : null;
  const photo = campus && failedPhoto !== campus.urls.original ? campus : capitalPhoto;
  const view = journeyState.view;
  // Заголовок пути («Путь поступления: Китай»; «Пока не решил» - без страны): скрытый заголовок шапки и название карточки шагов.
  const pathTitle = view ? (view.countryName ? format(timeline.headingCountry, { country: view.countryName }) : timeline.heading) : null;

  // После сохранения страны читалка называет новый заголовок пути (веб: фокус на заголовок блока). Пока заголовок прежний, ждём:
  // выбор уже сохранён, а ответ ещё обновляет путь.
  const announceFrom = useRef<string | null>(null);
  useEffect(() => {
    if (announceFrom.current === null || pathTitle === null || pathTitle === announceFrom.current) return;
    AccessibilityInfo.announceForAccessibility(pathTitle);
    announceFrom.current = null;
  }, [pathTitle]);

  // Блок встаёт на место после раскладки: прокрутка к нему, когда его место известно (y - от верха содержимого).
  const placed = (slot: "list" | "path") => (y: number) => {
    offsets.current[slot] = y;
    if (pending === slot) {
      setPending(null);
      scrollTo(slot);
    }
  };

  // Пилюля шага: текущий шаг раскрывает путь и встаёт под верх экрана (`jumpToCurrent`); «Поступление завершено» и «Все шаги»
  // раскрывают путь и ведут к его карточке.
  const openSteps = () => {
    if (journeyState.strip?.kind === "step" && journeyState.currentStep) {
      journeyState.jumpToCurrent();
      return;
    }
    if (journeyState.folded) {
      journeyState.setFolded(false);
      setPending("path");
    } else scrollTo("path");
  };

  const slot = (id: (typeof slots)[number]) => {
    switch (id) {
      case "evo":
        return evoAction ? <EvoTaskCard action={evoAction} /> : null;
      case "case":
        return assisted ? <CaseCard overview={overview.data ?? null} load={loadOf(overview, m)} now={now} /> : <ApplicationCard application={application.data ?? null} now={now} />;
      case "dates":
        return <DatesCard items={dated} today={homeToday(now)} />;
      case "csca":
        return cscaCard ? <CscaCard view={cscaCard} /> : null;
      case "list":
        return (
          <HomeList
            tab={listTab}
            onTabChange={(next) => {
              setListTab(next);
              setFavoritesAll(false);
            }}
            favoritesAll={favoritesAll}
            onFavoritesAll={setFavoritesAll}
            now={now}
          />
        );
    }
  };

  // Блоки списка экрана: шапка за полями экрана (от верха и во всю ширину), под ней на листе выбор страны, весь путь (пока он
  // раскрыт) и блоки «Главной». Первый блок листа стоит на 16 ниже его скруглённого верха, остальные - через BLOCK_GAP.
  const blocks: ReactElement[] = [
    <View key="home-hero" testID="home-screen" style={{ marginTop: -16, marginHorizontal: -16 }}>
      <HomeHero
        content={{
          displayName,
          studyCountry,
          intake: journey.view?.intake.label ?? null,
          countdown,
          country: view ? { open: pickerOpen, onPress: () => setPickerOpen(!pickerOpen) } : null,
        }}
        bell={assisted}
        photo={photo}
        onPhotoFailed={setFailedPhoto}
        step={heroStep(journeyState)}
        stepsOpen={!journeyState.folded}
        onStep={openSteps}
        pathHeading={pathTitle}
      />
    </View>,
  ];
  const gap = () => (blocks.length === 1 ? FIRST_GAP : BLOCK_GAP);
  if (view && pickerOpen) {
    // Откуда страна. На шапке подписи нет (19.11.2026): её говорит подсказка выбора страны, когда студент его открывает.
    const source = choiceData?.source ?? null;
    const sourceNote = source === "application" ? timeline.sourceApplication : source === "case" ? timeline.sourceCase : null;
    blocks.push(
      <View key="country-picker" testID="country-picker" style={{ marginTop: gap() }}>
        <SheetCard>
          <CountryPicker
            current={view.choice}
            source={source}
            lead={sourceNote ? `${sourceNote} ${timeline.changeLead}` : timeline.changeLead}
            onDone={() => {
              setPickerOpen(false);
              announceFrom.current = pathTitle;
            }}
            onCancel={() => setPickerOpen(false)}
          />
        </SheetCard>
      </View>,
    );
  }
  if (view && !journeyState.folded && pathTitle) {
    blocks.push(<PathCard key="journey-path" journey={journeyState} assisted={assisted} title={pathTitle} marginTop={gap()} onLayout={(y) => placed("path")(y)} />);
  }
  if (showCountryChoice(journey.view !== null)) {
    blocks.push(
      <View key="country-choice" style={{ marginTop: gap() }}>
        {choiceLoad?.state === "loading" ? (
          <SheetCard>
            <CardSkeleton label={`${t("timeline").chooseTitle}. ${m("state.loading")}`} lines={3} />
          </SheetCard>
        ) : (
          <CountryChoiceCard readFailed={choiceLoad?.state === "error"} readFailedMessage={choiceLoad?.state === "error" ? choiceLoad.message : ""} />
        )}
      </View>,
    );
  }
  for (const id of slots) {
    const content = slot(id);
    // Пустое место не рисуется (веб: `{csca ? <div className="pt-home-slot">…</div> : null}`): иначе у выбравшего Китай, пока
    // карточка CSCA не прочиталась или чтение не удалось, под последним блоком оставался бы пустой промежуток.
    if (content === null) continue;
    const enter = SLOT_ENTER[id];
    const onLayout = id === "list" ? (event: LayoutChangeEvent) => placed("list")(event.nativeEvent.layout.y) : undefined;
    const style = { marginTop: gap() };
    // Задача команды EVO стоит вне колонок веба и не входит по очереди; остальные блоки входят с шагом `stagger`.
    blocks.push(
      enter === null ? (
        <View key={id} testID={`slot-${id}`} style={style} onLayout={onLayout}>
          {content}
        </View>
      ) : (
        <Enter key={id} testID={`slot-${id}`} index={enter} style={style} onLayout={onLayout}>
          {content}
        </Enter>
      ),
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Screen
        topInset={false}
        tabBar
        onRefresh={() => void refresh()}
        refreshing={refreshing}
        scrollRef={scroller}
        onScrollY={(y) => {
          scrollY.current = y;
          statusBar.onScrollY(y);
        }}
      >
        {blocks}
      </Screen>
      <StatusBarBacking opacity={statusBar.backing} height={insetTop} />
    </View>
  );
}
