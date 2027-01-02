// Тест на время CSCA: вступление, прохождение, итог и разбор. Вся логика (часы по серверному
// времени, пачки сохранения, замороженные запросы, завершение) живёт в CscaTestSession.
// Новый вид (30.11.2026): страница стека со своей стрелкой «назад»; вступление - карточка без рамки (вид теста, факты строками через
// линию), сверху прохождения карточка «Отвечено» с навигатором, кнопки высотой 50 со скруглением 14, итог - карточка
// со счётом, датой, фактами и кнопками, разбивки по модулям и темам строками одной карточки с полосой цветом текста. Поясняющей
// строки сайта под «Разбором заданий» («Неверные ответы добавлены в «Ошибки»…») нет: на экране заголовки, данные и кнопки
// (замечание владельца 01.12.2026); оговорка «оценка EVO, а не балл CSCA» остаётся.
// Вступление (владелец, 02.12.2026): без вводного текста из базы и без правил «Ответы можно менять до конца», «Ответы сохраняются
// сами», «Разбор откроется после завершения». Остаются факты теста (заданий, время, можно ли закончить раньше) и предупреждения о
// последствиях: «Таймер идёт, даже если закрыть приложение» и у пробного теста «Когда время выйдет, ответы отправятся сами».
import { router, useNavigation, usePreventRemove } from "expo-router";
import { Flag } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, AppState, Modal, Pressable, StyleSheet, View } from "react-native";

import { formatClock, type CscaSubject, type CscaTestAttempt } from "@web/lib/portal/csca";
import type { PortalStrings } from "@web/lib/portal/i18n";

import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey } from "@/api/queries";
import { StatusChip } from "@/features/hub/controls";
import { HubCard, SectionHeading, font } from "@/features/hub/parts";
import { cscaDayLabelSafe } from "@/features/learning/csca/format";
import { ItemCard } from "@/features/learning/csca/ItemCard";
import { cscaTopicsFallback, openCscaTopics, subjectParams } from "@/features/learning/csca/routes";
import { tint } from "@/features/learning/csca/tint";
import { useWarmMath } from "@/features/learning/math/useWarmMath";
import { usePageScroll, useRevealBlock, type PageScroll } from "@/features/learning/page-reveal";
import { ReportSheet } from "@/features/learning/csca/ReportSheet";
import { useCscaHome, useCscaTestResult, useInvalidateCsca } from "@/features/learning/queries";
import { introRules, resultActions, resultFacts, resultTallies, type TallyRow } from "@/features/learning/test-runner/result-model";
import { CscaTestSession, defaultEnv, type TestUiState } from "@/features/learning/test-runner/session";
import { TestNavigator } from "@/features/learning/test-runner/TestNavigator";
import { BUTTON_SHAPE, RowGroup, ShareBar } from "@/features/learning/tests/look";
import { StackPage, SubHeader, useBack } from "@/features/learning/ui";
import { useLang } from "@/i18n/LangProvider";
import type { MobileStringKey } from "@/i18n";
import { useAbandonOnSignOut } from "@/session/sign-out-signal";
import { useIsFocused } from "@/lib/focus";
import { holdSection } from "@/shell/held-sections";
import { switchToSection } from "@/shell/open-section";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { announce } from "@/ui/a11y";
import { Button } from "@/ui/Button";
import { CardSkeleton, InlineAlert, LinkButton, MIN_TARGET } from "@/ui/CardParts";
import type { ScrollTarget } from "@/ui/Screen";
import { Text } from "@/ui/Text";

/** Текст сбоя без слов веба «в другой вкладке» и «Обновите страницу»: в приложении ни вкладок, ни страниц нет. */
function errorText(code: string | null, c: PortalStrings<"csca">, m: (key: MobileStringKey) => string): string {
  return code === "denied" ? c.errorDenied : code === "unavailable" ? c.errorUnavailable : code === "conflict" ? m("learn.testConflict") : m("learn.testRejected");
}

/** Загрузка страницы теста: скелетон в карточке нового вида. */
function Loading({ lines = 4, testID }: { lines?: number; testID?: string }) {
  const { m } = useLang();
  return (
    <HubCard style={{ padding: 16 }}>
      <CardSkeleton label={m("state.loading")} lines={lines} testID={testID} />
    </HubCard>
  );
}

export function TestScreen({ formId, attemptId, subject = "math" }: { formId: string; attemptId: string | null; subject?: CscaSubject }) {
  const { m, t } = useLang();
  const back = useBack(cscaTopicsFallback(subject));
  const c = t("csca");
  const home = useCscaHome(true, subject);
  const shown = useCscaTestResult(attemptId);
  const form = home.data?.tests.find((x) => x.formId === formId) ?? null;
  const titleFor = (lang: "ru" | "ky") => (form ? (lang === "ky" ? form.metadata.title_ky : form.metadata.title_ru) : c.testTitle);
  const { lang } = useLang();

  if (attemptId !== null && shown.data === undefined) {
    return (
      <StackPage header={<SubHeader title={titleFor(lang)} subtitle={c[`subjectName.${subject}`]} onBack={back} backLabel={c.backToHome} testID="test-title" />} testID="test-screen">
        {shown.status === "error" ? <InlineAlert message={m(loadErrorKey(shown.error))} retryLabel={m("gate.retry")} onRetry={() => void shown.refetch()} testID="test-load-error" /> : <Loading />}
      </StackPage>
    );
  }
  if (attemptId === null && !form) {
    return (
      <StackPage header={<SubHeader title={c.testTitle} subtitle={c[`subjectName.${subject}`]} onBack={back} backLabel={c.backToHome} testID="test-title" />} testID="test-screen">
        {home.status === "error" ? <InlineAlert message={m(loadErrorKey(home.error))} retryLabel={m("gate.retry")} onRetry={() => void home.refetch()} testID="test-load-error" /> : <Loading />}
      </StackPage>
    );
  }
  return <TestFlow key={`${formId}:${attemptId ?? ""}`} formId={formId} subject={subject} knownDraft={form?.draft?.attemptId ?? null} initialResult={shown.data ?? null} form={form} />;
}

type Form = NonNullable<ReturnType<typeof useCscaHome>["data"]>["tests"][number];

function TestFlow({ formId, subject, knownDraft, initialResult, form }: { formId: string; subject: CscaSubject; knownDraft: string | null; initialResult: CscaTestAttempt | null; form: Form | null }) {
  const { transport } = usePortalApi();
  const [session] = useState(() => new CscaTestSession(defaultEnv(transport), formId, knownDraft, initialResult));
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const invalidate = useInvalidateCsca();
  const { lang, m, t, format } = useLang();
  const c = t("csca");
  const back = useBack(cscaTopicsFallback(subject));

  useWarmMath();
  useEffect(() => () => session.dispose(), [session]);
  // Выход из аккаунта: токен отозван, ни таймер, ни закрытие экрана больше ничего не шлют (QA 23: `save_learning_test_v1` с отозванным токеном, 401).
  useAbandonOnSignOut(session);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (status) => (status === "active" ? session.onForeground() : session.onBackground()));
    return () => sub.remove();
  }, [session]);
  const phase = state.phase;
  useEffect(() => {
    if (phase === "result") invalidate();
  }, [phase, invalidate]);
  // Начатая попытка уже лежит на сервере: главная CSCA, «Главная» и «Учёба» читаются заново сразу, а не когда кэш устареет,
  // и предлагают «Продолжить тест». Ждём ответ `start()`, а не смену фазы: ученик мог уйти, пока шёл старт.
  const begin = () => void session.start().finally(invalidate);

  // Читалке: за минуту до конца (веб: `minuteNotice` ровно при 60 с), «Время вышло» или «Подводим итог» при завершении, счёт
  // после итога и номер задания после перехода (веб переводит фокус на заголовок). Открытие прошлого итога ничего не говорит.
  const total = state.attempt?.items.length ?? 0;
  const atMinute = phase === "running" && state.remaining === 60;
  useEffect(() => {
    if (atMinute) announce(format(c.remainingAria, { time: formatClock(60) }));
  }, [atMinute, c, format]);
  const finishingNow = phase === "finishing";
  const finishingText = state.remaining === 0 ? c.timeUp : c.finishing;
  useEffect(() => {
    if (finishingNow) announce(finishingText);
  }, [finishingNow, finishingText]);
  const previousPhase = useRef(phase);
  const score = state.attempt?.result ? format(c.resultScore, { correct: String(state.attempt.result.correctCount), total: String(state.attempt.result.itemsTotal) }) : null;
  useEffect(() => {
    const came = previousPhase.current === "running" || previousPhase.current === "finishing";
    previousPhase.current = phase;
    if (phase === "result" && came && score) announce(score);
  }, [phase, score]);
  const shownIndex = useRef(state.index);
  const counter = format(c.itemCounter, { n: String(state.index + 1), total: String(total) });
  useEffect(() => {
    if (shownIndex.current === state.index) return;
    shownIndex.current = state.index;
    if (phase === "running") announce(counter);
  }, [state.index, phase, counter]);

  const title = state.attempt ? (lang === "ky" ? state.attempt.metadata.title_ky : state.attempt.metadata.title_ru) : form ? (lang === "ky" ? form.metadata.title_ky : form.metadata.title_ru) : c.testTitle;
  const running = phase === "running" || phase === "finishing";
  // Свайп назад и системная «назад» не должны терять неотправленные ответы: пока идёт тест,
  // уход перехватывается и спрашивает подтверждение; жест закрыт, и экран закрывается через flush.
  const navigation = useNavigation();
  const scroller = useRef<ScrollTarget>(null);
  const page = usePageScroll(scroller);
  // Страница одна и та же прокрутка, а содержимое под ней меняется: «Перед началом» длиннее первого задания, и студент жмёт «Начать»,
  // долистав до кнопки (QA 23, D3). Так же итог открывается сверху, а не с низа последнего задания, и «Пройти ещё раз» возвращает к началу.
  // Смена задания внутри теста сбрасывает прокрутку сама (`Runner`). Сброс при смене стадии, а не фазы: `running` и `finishing` одна стадия.
  const stage = phase === "result" ? "result" : running ? "runner" : "intro";
  const shownStage = useRef(stage);
  useEffect(() => {
    if (shownStage.current === stage) return;
    shownStage.current = stage;
    page.toTop();
  }, [stage, page]);
  const [leaving, setLeaving] = useState<Parameters<typeof navigation.dispatch>[0] | null>(null);
  // Пока сервер не подтвердил ответы, раздел удерживается: с «Учёбы» и «Главной» он откроется на этом тесте, а не с начала
  // (закрытый тест досылает ответы только один раз, без связи они пропали бы).
  const unconfirmed = state.saveStatus === "pending" || state.saveStatus === "saving" || state.saveStatus === "retrying";
  useEffect(
    () => (running && unconfirmed ? holdSection("csca", () => switchToSection(navigation, "csca")) : undefined),
    [running, unconfirmed, navigation],
  );
  // Спрашиваем только когда ученик уходит с самого экрана теста: вопрос с другой вкладки всплывал бы поверх чужого экрана.
  const focused = useIsFocused();
  const unsent = state.saveStatus === "retrying";
  usePreventRemove(running && focused && leaving === null, ({ data }) => confirmLeave(session, () => setLeaving(data.action), unsent, m));
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !running });
  }, [navigation, running]);
  useEffect(() => {
    if (leaving) navigation.dispatch(leaving);
  }, [leaving, navigation]);

  return (
    <StackPage
      header={<SubHeader title={title} subtitle={c[`subjectName.${subject}`]} onBack={back} backLabel={c.backToHome} testID="test-title" right={running && state.remaining !== null ? <Clock state={state} /> : undefined} />}
      testID="test-screen"
      scrollRef={scroller}
      onScrollY={page.onScrollY}
    >
      {phase === "intro" || phase === "starting" ? <Intro form={form} subject={subject} state={state} onStart={begin} /> : null}
      {phase === "running" || phase === "finishing" ? <Runner session={session} state={state} page={page} /> : null}
      {phase === "result" && state.attempt ? <Result attempt={state.attempt} subject={subject} onRestart={() => session.restart()} /> : null}
    </StackPage>
  );
}

/** Выход из прохода по стрелке: ответы сохраняются, таймер сервера продолжает идти. Без связи вопрос честно говорит, что не всё ушло. */
function confirmLeave(session: CscaTestSession, back: () => void, unsent: boolean, m: (key: MobileStringKey) => string) {
  Alert.alert(m("learn.testExitTitle"), m(unsent ? "learn.testExitUnsent" : "learn.testExitBody"), [
    { text: m("learn.testExitStay"), style: "cancel" },
    {
      text: m("learn.testExitLeave"),
      style: "destructive",
      onPress: () => {
        void session.flush({ settle: true }).finally(back);
      },
    },
  ]);
}

/**
 * Часы в шапке (веб: `role="timer"`). Подпись для читалки меняется каждую секунду, но живой областью часы не объявлены: раньше
 * на последней минуте Android читал бы каждое число. Минуту до конца читалке говорит `announce` один раз (в `TestFlow`).
 * Последняя минута красится цветом предупреждения, как `data-low` у веба.
 */
function Clock({ state }: { state: TestUiState }) {
  const { t, format } = useLang();
  const { tokens } = useTheme();
  const c = t("csca");
  const left = state.remaining ?? 0;
  const low = left <= 60;
  return (
    <View style={{ paddingRight: 12 }} accessible accessibilityRole="timer" accessibilityLabel={format(c.remainingAria, { time: formatClock(left) })}>
      <Text variant="caption" tone="text2">
        {c.remaining}
      </Text>
      <Text variant="data" bold style={low ? { color: tokens.warn } : undefined} testID="test-clock">
        {formatClock(left)}
      </Text>
    </View>
  );
}

function Intro({ form, subject, state, onStart }: { form: Form | null; subject: CscaSubject; state: TestUiState; onStart: () => void }) {
  const { m, t, format } = useLang();
  const c = t("csca");
  if (!form) return null;
  const minutes = Math.floor(form.durationSeconds / 60);
  const seconds = form.durationSeconds % 60;
  const time = seconds === 0 ? format(c.durationMinutes, { m: String(minutes) }) : format(c.durationMinutesSeconds, { m: String(minutes), s: String(seconds) });
  // Вводного текста из базы (`metadata.intro_ru` и `intro_ky`: «24 задания, 30 минут. Это не экзамен: итог покажет, с каких тем
  // начать…») на экране нет: он есть в модели, но намеренно не рисуется (владелец 02.12.2026). Главные числа теста - сколько заданий и
  // сколько минут, можно ли закончить раньше - стоят строками-фактами ниже и собираются из полей теста, а не из этого текста.
  return (
    <View style={{ gap: 16 }}>
      <HubCard style={{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 4, gap: 6 }}>
        <Text variant="heading" accessibilityRole="header" testID="test-intro-title" style={font.cardTitle}>
          {c.testTitle}
        </Text>
        <View style={{ marginTop: 6 }} testID="test-facts">
          <Fact label={c.testIntroItems} value={String(form.itemsTotal)} />
          <Fact label={c.testIntroTime} value={time} />
          <Fact label={c.testIntroEarly} value={form.allowEarlyFinish ? c.testIntroEarlyYes : c.testIntroEarlyNo} />
        </View>
      </HubCard>
      <View style={{ gap: 6, paddingHorizontal: 4 }} testID="test-rules">
        {introRules(form.allowEarlyFinish, c, m("learn.ruleClock")).map((line) => (
          <Text key={line} variant="secondary" tone="text2">
            • {line}
          </Text>
        ))}
      </View>
      {state.error ? <InlineAlert message={errorText(state.error, c, m)} testID="test-start-error" /> : null}
      <Button label={state.phase === "starting" ? c.testStarting : form.draft ? c.testResume : c.testBegin} busy={state.phase === "starting"} onPress={onStart} style={BUTTON_SHAPE} testID="test-begin" />
      <LinkButton label={c.backToTopics} onPress={() => openCscaTopics(subject)} disabled={state.phase === "starting"} testID="test-intro-topics" />
    </View>
  );
}

/** Факт вступления строкой: подпись слева, значение справа (длинное переносится), линия над строкой; читалка слышит «подпись: значение». */
function Fact({ label, value }: { label: string; value: string }) {
  const { tokens } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 48, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}
    >
      <Text variant="secondary" tone="text2" style={{ flexShrink: 0, maxWidth: "50%" }}>
        {label}
      </Text>
      <Text variant="body" style={[font.rowTitle, { flexShrink: 1, textAlign: "right" }]}>
        {value}
      </Text>
    </View>
  );
}

function Runner({ session, state, page }: { session: CscaTestSession; state: TestUiState; page: PageScroll }) {
  const { m, t, format } = useLang();
  const { tokens } = useTheme();
  const c = t("csca");
  const attempt = state.attempt as CscaTestAttempt;
  const [confirming, setConfirming] = useState(false);
  const [reporting, setReporting] = useState<string | null>(null);
  const item = attempt.items[state.index];
  const answeredCount = Object.keys(state.answers).length;
  const flagged = state.flags.includes(item.itemKey);
  const finishing = state.phase === "finishing";
  const status = state.saveStatus === "pending" || state.saveStatus === "saving" ? c.saveSaving : state.saveStatus === "retrying" ? c.saveRetrying : state.saveStatus === "saved" ? c.saveSaved : c.saveIdle;
  const last = state.index === attempt.items.length - 1;
  // Устойчивая функция: навигатор обёрнут в `memo`, а часы перерисовывают экран каждые полсекунды.
  const goTo = useCallback((next: number) => session.goTo(next), [session]);
  // Новое задание читается с начала: после «Далее» внизу страницы прокрутка вернулась бы к его концу (веб переводит фокус на заголовок).
  const shownIndex = useRef(state.index);
  useEffect(() => {
    if (shownIndex.current === state.index) return;
    shownIndex.current = state.index;
    page.toTop();
  }, [state.index, page]);
  // Сообщения о сбое стоят над заданием, а «Завершить» внизу (QA 24, N2): страница идёт к ним, только когда студент нажал «Завершить»
  // и получил отказ (при втором отказе строки те же, а нажатие ответа ждёт). Сообщение из фонового сохранения посреди теста
  // («Попытка изменилась…», «Ответ не принят…», «нет доступа») страницу не двигает: студент читает задание, и его нельзя уводить
  // от текста; на следующем задании страница и так открывается сверху, где сообщение стоит. Один раз на отказ; только если верх
  // сообщений выше видимой части (`page-reveal.ts`).
  const hasNotices = state.notice !== null || state.error !== null;
  const block = useRevealBlock(page);
  const wasFinishing = useRef(false);
  useEffect(() => {
    const finishFailed = wasFinishing.current && !finishing;
    wasFinishing.current = finishing;
    if (!hasNotices) block.hide();
    else if (finishFailed) block.show();
  }, [hasNotices, finishing, block]);
  // Верхняя строка как на вебе: «Отвечено X из Y» и состояние сохранения; при завершении слова «Время вышло» или «Подводим итог».
  const barStatus = finishing ? (state.remaining === 0 ? c.timeUp : c.finishing) : status;
  return (
    <View style={{ gap: 12 }} onLayout={block.onRootLayout} testID="test-runner">
      <HubCard style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", columnGap: 16, rowGap: 2 }}>
          <Text variant="body" style={font.rowTitle} testID="test-answered">
            {format(c.answeredCount, { answered: String(answeredCount), total: String(attempt.items.length) })}
          </Text>
          {/* Состояние сохранения читается живой областью; слова завершения читает `announce` (в `TestFlow`), иначе Android скажет их дважды. */}
          <Text variant="secondary" tone="text2" style={[font.sub, state.saveStatus === "retrying" && !finishing ? { color: tokens.warn, fontFamily: sansFont("semibold") } : null]} accessibilityLiveRegion={finishing ? "none" : "polite"} testID="test-save-status">
            {barStatus}
          </Text>
        </View>
        <TestNavigator attempt={attempt} answers={state.answers} flags={state.flags} index={state.index} disabled={finishing} onPick={goTo} />
      </HubCard>
      {hasNotices ? (
        <View style={{ gap: 12 }} onLayout={block.onBlockLayout} testID="test-notices">
          {state.notice === "finishUnsent" ? <InlineAlert message={c.finishUnsent} testID="test-unsent" /> : null}
          {state.notice === "conflict" ? <InlineAlert message={m("learn.testConflict")} testID="test-conflict" /> : null}
          {state.error ? <InlineAlert message={errorText(state.error, c, m)} testID="test-error" /> : null}
        </View>
      ) : null}
      <ItemCard
        key={item.itemKey}
        item={item}
        figure={item.figureKey ? attempt.figures[item.figureKey] ?? null : null}
        counter={format(c.itemCounter, { n: String(state.index + 1), total: String(attempt.items.length) })}
        state={{ kind: "test", selected: state.answers[item.itemKey] ?? null }}
        onSelect={(id) => session.select(item.itemKey, id)}
        onReport={() => setReporting(item.itemKey)}
        footer={
          <View style={{ gap: 8 }}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: flagged, disabled: finishing }}
              disabled={finishing}
              onPress={() => session.toggleFlag(item.itemKey)}
              testID="test-flag"
              // Пилюля, как чипы нового вида: отмеченное - рамка и оттенок цвета флажка на ячейке навигатора, слово то же.
              style={{ minHeight: MIN_TARGET, alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, borderRadius: tokens.radiusChip, borderWidth: 1, borderColor: flagged ? tokens.warn : tokens.line, backgroundColor: flagged ? tint(tokens.warn, 10) : tokens.surface }}
            >
              <Flag size={18} strokeWidth={1.75} color={flagged ? tokens.warn : tokens.text2} fill={flagged ? tokens.warn : "none"} />
              <Text variant="secondary" bold={flagged}>
                {c.flag}
              </Text>
            </Pressable>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button variant="ghost" label={c.prev} disabled={state.index === 0 || finishing} onPress={() => goTo(state.index - 1)} style={[BUTTON_SHAPE, { flex: 1 }]} testID="test-prev" />
              <Button variant="ghost" label={c.next} disabled={last || finishing} onPress={() => goTo(state.index + 1)} style={[BUTTON_SHAPE, { flex: 1 }]} testID="test-next" />
            </View>
          </View>
        }
      />
      {attempt.allowEarlyFinish ? (
        // Как на вебе: сдать досрочно не главное действие во время теста (красная кнопка тянула к ней).
        <Button variant="ghost" label={c.finish} onPress={() => setConfirming(true)} disabled={finishing} style={BUTTON_SHAPE} testID="test-finish" />
      ) : (
        <Text variant="secondary" tone="text2" style={[font.sub, { paddingHorizontal: 4 }]} testID="test-mock-note">
          {c.mockNoFinish}
        </Text>
      )}
      <Modal visible={confirming} transparent animationType="fade" onRequestClose={() => setConfirming(false)}>
        <View style={{ flex: 1, backgroundColor: tokens.dialogBackdrop, justifyContent: "center", padding: 24 }}>
          <HubCard style={{ padding: 20, gap: 12 }} testID="test-confirm">
            <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
              {c.finish}
            </Text>
            <Text variant="secondary">{format(c.finishConfirm, { answered: String(answeredCount), total: String(attempt.items.length) })}</Text>
            <Button label={c.finishYes} onPress={() => { setConfirming(false); void session.finalize(); }} style={BUTTON_SHAPE} testID="test-confirm-yes" />
            <Button variant="ghost" label={c.finishNo} onPress={() => setConfirming(false)} style={BUTTON_SHAPE} testID="test-confirm-no" />
          </HubCard>
        </View>
      </Modal>
      {reporting ? <ReportSheet itemKey={reporting} visible onClose={() => setReporting(null)} /> : null}
    </View>
  );
}

// ---- итог и разбор ---------------------------------------------------------------------------

function Result({ attempt, subject, onRestart }: { attempt: CscaTestAttempt; subject: CscaSubject; onRestart: () => void }) {
  const { lang, m, t, format } = useLang();
  const c = t("csca");
  const home = useCscaHome(true, subject);
  const [reporting, setReporting] = useState<string | null>(null);
  const result = attempt.result;
  const review = attempt.review;
  if (!result || !review) return <InlineAlert message={m("learn.testNoResult")} testID="test-result-missing" />;
  const tallies = resultTallies(result, home.data, lang, c);
  const actions = resultActions(attempt, home.data, lang, c);
  const byItem = Object.fromEntries(attempt.items.map((it) => [it.itemKey, it]));
  const run = (action: (typeof actions)[number]) => {
    if (action.kind === "lesson") router.navigate({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: action.lessonId, ...subjectParams(subject) } });
    else if (action.kind === "topics") openCscaTopics(subject);
    else onRestart();
  };
  return (
    <View style={{ gap: 16 }} testID="test-result">
      <HubCard style={{ padding: 16, gap: 12 }}>
        {/* Счёт, оговорка «оценка EVO, а не балл CSCA» и день попытки (раньше стоял в самом конце, под разбором всех заданий). */}
        <View style={{ gap: 4 }}>
          <Text variant="display" accessibilityRole="header" testID="result-score" style={{ fontSize: 30, lineHeight: 36 }}>
            {format(c.resultScore, { correct: String(result.correctCount), total: String(result.itemsTotal) })}
          </Text>
          <Text variant="secondary" tone="text2" style={font.sub}>
            {c.resultCaption}
          </Text>
          <Text variant="secondary" tone="text2" style={font.sub} testID="result-day">
            {cscaDayLabelSafe(result.completedAt, lang)}
          </Text>
        </View>
        <View testID="result-facts">
          {resultFacts(result, c).map((fact) => (
            <ResultFact key={fact.key} label={fact.label} value={fact.value} testID={`result-fact-${fact.key}`} />
          ))}
        </View>
        {/* Кнопки сразу под итогом, до длинного списка разбора: урок слабой темы, «К темам», «Пройти ещё раз». */}
        <View style={{ gap: 10 }} testID="result-actions">
          {actions.map((action) => (
            <Button
              key={action.kind}
              variant={action.primary ? "primary" : "ghost"}
              label={action.label}
              onPress={() => run(action)}
              // Название темы в кнопке идёт в две-три строки: без полей сверху и снизу текст упирался в края.
              style={[BUTTON_SHAPE, { paddingVertical: 10 }]}
              testID={action.kind === "lesson" ? "result-next" : action.kind === "topics" ? "result-topics" : "result-restart"}
            />
          ))}
        </View>
      </HubCard>
      <Tally title={c.bySectionHeading} rows={tallies.sections} tallyFormat={c.tallyLabel} testID="tally-sections" />
      {tallies.titlesKnown || home.status === "error" ? (
        <Tally title={c.byTopicHeading} rows={tallies.topics} tallyFormat={c.tallyLabel} testID="tally-topics" />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionHeading title={c.byTopicHeading} />
          <Loading lines={3} testID="tally-topics-skeleton" />
        </View>
      )}
      <View style={{ gap: 10 }}>
        <SectionHeading title={c.reviewListHeading} />
        <View style={{ gap: 16 }}>
          {review.map((entry, i) => {
            const item = byItem[entry.itemKey];
            if (!item) return null;
            return (
              <View key={entry.itemKey} style={{ gap: 8 }} testID={`review-${i + 1}`}>
                {entry.seconds !== null || entry.flagged ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
                    {entry.seconds !== null ? (
                      <Text variant="secondary" tone="text2" style={font.sub}>
                        {format(c.secondsSpent, { n: String(entry.seconds) })}
                      </Text>
                    ) : null}
                    {entry.flagged ? <StatusChip label={c.legendFlagged} tone="neutral" testID="review-flagged" /> : null}
                  </View>
                ) : null}
                <ItemCard
                  item={item}
                  figure={item.figureKey ? attempt.figures[item.figureKey] ?? null : null}
                  counter={format(c.itemCounter, { n: String(i + 1), total: String(review.length) })}
                  state={{ kind: "answered", selected: entry.selected, correct: entry.correct, explain: entry.explain }}
                  onReport={() => setReporting(entry.itemKey)}
                />
              </View>
            );
          })}
        </View>
      </View>
      {reporting ? <ReportSheet itemKey={reporting} visible onClose={() => setReporting(null)} /> : null}
    </View>
  );
}

/** Факт итога: подпись над значением (темп - целая фраза), линия над строкой. */
function ResultFact({ label, value, testID }: { label: string; value: string; testID: string }) {
  const { tokens } = useTheme();
  return (
    <View testID={testID} style={{ gap: 2, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}>
      <Text variant="caption" tone="text2">
        {label}
      </Text>
      <Text variant="secondary" bold>
        {value}
      </Text>
    </View>
  );
}

/** Итог по модулю или теме: название (у темы с английским под ним), «N из M» и полоса доли верных (веб `.cs-tally`) - строками одной карточки. */
function Tally({ title, rows, tallyFormat, testID }: { title: string; rows: readonly TallyRow[]; tallyFormat: string; testID?: string }) {
  const { format } = useLang();
  if (rows.length === 0) return null;
  return (
    <View style={{ gap: 10 }} testID={testID}>
      <SectionHeading title={title} />
      <RowGroup>
        {rows.map((row) => (
          <View key={row.key} style={{ padding: 16, gap: 8 }} testID={`tally-${row.key}`}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="body" style={font.rowTitle}>
                  {row.label}
                </Text>
                {row.labelEn ? (
                  <Text variant="secondary" tone="text2" style={font.sub} accessibilityLanguage="en">
                    {row.labelEn}
                  </Text>
                ) : null}
              </View>
              <Text variant="secondary" bold style={{ fontVariant: ["tabular-nums"] }}>
                {format(tallyFormat, { correct: String(row.correct), total: String(row.total) })}
              </Text>
            </View>
            <ShareBar share={row.ratio} fillTestID={`tally-bar-${row.key}`} />
          </View>
        ))}
      </RowGroup>
    </View>
  );
}
