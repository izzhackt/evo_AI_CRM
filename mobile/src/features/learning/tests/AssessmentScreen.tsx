// Прохождение теста и результат: english36 (36 заданий, «не знаю» среди вариантов) и orvis92 (92
// утверждения, шкала). Вердикта по ходу нет; результат и разбор приходят в ответе завершения.
// Раннер как на сайте: страницы (english36 по одному заданию, orvis92 по четыре утверждения), цельная полоса прогресса,
// уход только после подтверждённого сохранения, конфликт без молчаливой замены ответов; начатый тест открывается сразу
// на первом пропущенном вопросе (веб: `AssessmentPage.tsx`). Новый вид (30.11.2026): страница стека со своей стрелкой «назад»,
// «Перед началом» и «Тест пока недоступен» - карточками без рамки, кнопка высотой 50.
// Вход в тест без «простыни» (дизайн-проверка #1634, замечание владельца 01.12.2026 о вводных абзацах): на первом экране заголовок
// «Перед началом», первое правило, ОДНА оговорка (первый пункт «Что важно знать о результате»: «предварительный скрининг EVO, а не
// сертификат…») и «Начать». Остальные правила и пункты о результате - под «?» у заголовка (как «Подходят вам» в «Профессиях»), в
// раскрытом виде их ровно столько, сколько пришло с сервера. Лида (он дублирует карточку каталога) и строки «Заданий: N. Можно сделать
// паузу…» (`introMeta`) на экране нет; строки словаря не менялись (они общие с сайтом), показ убран.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, View } from "react-native";

import { isAssessmentKey, type AssessmentAttempt, type StudentAssessmentKey } from "@web/lib/student-assessment-contract";

import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey } from "@/api/queries";
import { HubCard, font } from "@/features/hub/parts";
import { usePageScroll } from "@/features/learning/page-reveal";
import { HelpToggle } from "@/features/learning/professions/ProfessionsParts";
import { AssessmentRunner } from "@/features/learning/tests/AssessmentRunner";
import { AssessmentSession, defaultAssessmentEnv, type AssessmentUiState } from "@/features/learning/tests/assessment-session";
import { BUTTON_SHAPE } from "@/features/learning/tests/look";
import { RunnerPage } from "@/features/learning/tests/RunnerPage";
import { useAssessmentAttempt, useAssessmentCatalog } from "@/features/learning/tests/queries";
import { leaveTests, testsOrigin, type TestsOrigin } from "@/features/learning/tests/exit";
import { useLeaveGuard } from "@/features/learning/tests/useLeaveGuard";
import { StackPage, SubHeader } from "@/features/learning/ui";
import { useLang } from "@/i18n/LangProvider";
import { useAbandonOnSignOut } from "@/session/sign-out-signal";
import { Button } from "@/ui/Button";
import { CardSkeleton, InlineAlert } from "@/ui/CardParts";
import type { ScrollTarget } from "@/ui/Screen";
import { Text } from "@/ui/Text";
import { AssessmentResult } from "@/features/learning/tests/AssessmentResults";

/** Тест недоступен (нет в каталоге или чужой ключ): заголовок, пояснение и «вернитесь позже», как на сайте. */
function Unavailable() {
  const { t } = useLang();
  const s = t("tests");
  return (
    <HubCard style={{ padding: 16, gap: 8 }}>
      <Text variant="heading" accessibilityRole="header" testID="assessment-unavailable" style={font.cardTitle}>
        {s.unavailableTitle}
      </Text>
      <Text variant="secondary" tone="text2">
        {s.unavailableLead}
      </Text>
      <Text variant="secondary">{s.unavailableBody}</Text>
    </HubCard>
  );
}

/** Загрузка страницы теста: скелетон в карточке нового вида. */
function Loading() {
  const { m } = useLang();
  return (
    <HubCard style={{ padding: 16 }}>
      <CardSkeleton label={m("state.loading")} lines={4} />
    </HubCard>
  );
}

/** Подпись стрелки «назад» теста: туда, куда она ведёт (`leaveTests`): «Профессии», «Учёба» или каталог «Тестов». */
function backLabelFor(origin: TestsOrigin | null, words: Readonly<{ professions: string; study: string; catalog: string }>): string {
  return origin === "professions" ? words.professions : origin === "study" ? words.study : words.catalog;
}

export function AssessmentScreen({ instrumentKey, attemptId, from = null }: { instrumentKey: string; attemptId: string | null; from?: string | string[] | null }) {
  const { m, t, shell } = useLang();
  const origin = testsOrigin(from);
  const s = t("tests");
  const catalog = useAssessmentCatalog();
  const shown = useAssessmentAttempt(attemptId);
  const header = (title: string) => <SubHeader title={title} onBack={() => leaveTests(origin)} backLabel={backLabelFor(origin, { professions: shell["nav.professions"], study: m("shell.tabStudy"), catalog: s.backToCatalog })} testID="assessment-title" />;
  if (!isAssessmentKey(instrumentKey)) {
    return (
      <StackPage header={header(s.title)} testID="assessment-screen">
        <Unavailable />
      </StackPage>
    );
  }
  const instrument = catalog.data?.instruments.find((i) => i.instrumentKey === instrumentKey) ?? null;
  if (attemptId !== null && shown.data === undefined) {
    return (
      <StackPage header={header(s.title)} testID="assessment-screen">
        {shown.status === "error" ? <InlineAlert message={m(loadErrorKey(shown.error))} retryLabel={m("gate.retry")} onRetry={() => void shown.refetch()} /> : <Loading />}
      </StackPage>
    );
  }
  if (attemptId === null && !instrument) {
    return (
      <StackPage header={header(s.title)} testID="assessment-screen">
        {catalog.status === "error" ? <InlineAlert message={m(loadErrorKey(catalog.error))} retryLabel={m("gate.retry")} onRetry={() => void catalog.refetch()} /> : catalog.status === "success" ? <Unavailable /> : <Loading />}
      </StackPage>
    );
  }
  return <AssessmentFlow key={`${instrumentKey}:${attemptId ?? ""}`} instrumentKey={instrumentKey} knownDraft={instrument?.draftAttemptId ?? null} initial={shown.data ?? null} instrument={instrument} origin={origin} />;
}

type Instrument = NonNullable<ReturnType<typeof useAssessmentCatalog>["data"]>["instruments"][number];

function AssessmentFlow({ instrumentKey, knownDraft, initial, instrument, origin }: { instrumentKey: StudentAssessmentKey; knownDraft: string | null; initial: AssessmentAttempt | null; instrument: Instrument | null; origin: TestsOrigin | null }) {
  const { transport, userKey } = usePortalApi();
  const client = useQueryClient();
  const { m, t, shell } = useLang();
  const s = t("tests");
  const exit = useCallback(() => leaveTests(origin), [origin]);
  const backLabel = backLabelFor(origin, { professions: shell["nav.professions"], study: m("shell.tabStudy"), catalog: s.backToCatalog });
  const [session] = useState(() => new AssessmentSession(defaultAssessmentEnv(transport), instrumentKey, knownDraft, initial));
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const scroller = useRef<ScrollTarget>(null);
  const page = usePageScroll(scroller);
  useEffect(() => () => session.dispose(), [session]);
  // Выход из аккаунта: токен отозван, ни повтор, ни закрытие экрана больше ничего не шлют (QA 23: запись с отозванным токеном, 401).
  useAbandonOnSignOut(session);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (status) => {
      if (status !== "active") void session.flush();
    });
    return () => sub.remove();
  }, [session]);
  // Начатый тест открывается сразу на первом пропущенном вопросе, как на сайте: «Продолжить» с каталога не просит второго нажатия.
  // Пока читается черновик, показывается загрузка, а не «Перед началом».
  const [resuming, setResuming] = useState(knownDraft !== null && initial === null);
  useEffect(() => {
    if (!resuming) return;
    void session.start().finally(() => setResuming(false));
  }, [resuming, session]);
  const phase = state.phase;
  useEffect(() => {
    if (phase === "result") void client.invalidateQueries({ queryKey: ["portal", userKey, "assessments"] });
  }, [phase, client, userKey]);
  const title = state.attempt?.metadata.title ?? instrument?.metadata.title ?? s.title;
  const running = phase === "running" || phase === "completing";
  const { exitNotice, exitAttempts, saveAndExit, leaveAnyway } = useLeaveGuard({ session, active: running, back: exit });
  const loading = resuming && (phase === "intro" || phase === "starting");
  // Страница одна и та же прокрутка, а содержимое под ней меняется: «Перед началом» с раскрытыми правилами длиннее страницы вопросов, и
  // студент жмёт «Начать», долистав до кнопки. Без сброса тест открывался с той же прокруткой: первое задание выше экрана, наверху
  // второе (QA 23, D3). Так же итог открывается сверху, а не с низа последней страницы, и «Пройти заново» возвращает к началу. Переход
  // «страница теста» делает раннер сам (`page.toTop()`). Сброс при смене стадии, а не фазы: `running` и `completing` одна стадия (иначе
  // сбой завершения бросал бы студента наверх).
  const stage = phase === "result" ? "result" : phase === "intro" || phase === "starting" ? "intro" : "runner";
  const shownStage = useRef(stage);
  useEffect(() => {
    if (shownStage.current === stage) return;
    shownStage.current = stage;
    page.toTop();
  }, [stage, page]);
  return (
    <RunnerPage header={<SubHeader title={title} onBack={saveAndExit} backLabel={backLabel} testID="assessment-title" />} scrollRef={scroller} onScrollY={page.onScrollY} testID="assessment-screen">
      {loading ? <Loading /> : null}
      {!loading && (phase === "intro" || phase === "starting") ? <Intro instrument={instrument} state={state} onStart={() => void session.start()} resume={state.resumable} /> : null}
      {running && state.attempt ? <AssessmentRunner session={session} state={state} attempt={state.attempt} exitNotice={exitNotice} exitAttempts={exitAttempts} onSaveAndExit={saveAndExit} onLeaveAnyway={leaveAnyway} page={page} /> : null}
      {phase === "result" && state.attempt ? <AssessmentResult attempt={state.attempt} onRestart={() => session.restart()} back={origin === "professions" ? { label: shell["nav.professions"], onPress: exit } : null} /> : null}
    </RunnerPage>
  );
}

function Intro({ instrument, state, onStart, resume }: { instrument: Instrument | null; state: AssessmentUiState; onStart: () => void; resume: boolean }) {
  const { t } = useLang();
  const s = t("tests");
  const [open, setOpen] = useState(false);
  if (!instrument) return null;
  const { instructions, limitations } = instrument.metadata;
  const [rule] = instructions;
  const [caveat] = limitations;
  // «?» нужен, только когда за видимыми строками есть что раскрывать.
  const hasMore = instructions.length > 1 || limitations.length > 1;
  return (
    <View style={{ gap: 16 }}>
      <HubCard style={{ padding: 16, gap: 10 }} testID="assessment-intro">
        {/* Цель «?» 44 pt выше строки заголовка: строка растёт до неё, а поля сверху и снизу на столько же меньше (как у `SectionHeading`). */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginVertical: hasMore ? -10 : 0 }}>
          <Text variant="heading" accessibilityRole="header" style={[font.cardTitle, { flex: 1 }]}>
            {s.introHeading}
          </Text>
          {hasMore ? <HelpToggle label={`${s.introHeading}. ${s.introLimits}`} open={open} onPress={() => setOpen((value) => !value)} testID="assessment-intro-help" /> : null}
        </View>
        {open ? (
          <>
            <View style={{ gap: 8 }} testID="assessment-intro-rules">
              {instructions.map((line, i) => (
                <Text key={i} variant="body">
                  • {line}
                </Text>
              ))}
            </View>
            <View style={{ gap: 8 }} testID="assessment-intro-limits">
              <Text variant="body" accessibilityRole="header" style={font.rowTitle}>
                {s.introLimits}
              </Text>
              {limitations.map((line, i) => (
                <Text key={i} variant="secondary" tone="text2">
                  • {line}
                </Text>
              ))}
            </View>
          </>
        ) : (
          <>
            {rule ? <Text variant="body">{rule}</Text> : null}
            {caveat ? (
              <Text variant="secondary" tone="text2" testID="assessment-intro-caveat">
                {caveat}
              </Text>
            ) : null}
          </>
        )}
      </HubCard>
      {state.error ? <InlineAlert message={s[`error.${state.error === "denied" ? "denied" : "unavailable"}`]} testID="assessment-start-error" /> : null}
      <Button label={state.phase === "starting" ? s.startBusy : resume ? s.cardContinue : s.startButton} busy={state.phase === "starting"} onPress={onStart} style={BUTTON_SHAPE} testID="assessment-begin" />
    </View>
  );
}
