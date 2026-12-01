// Прохождение теста как на сайте (`components/portal/tests/AssessmentRunner.tsx`): сверху «Ответили на N из M», состояние
// сохранения и цельная полоса прогресса; ниже карточка со страницей заданий (english36 по одному, orvis92 по четыре
// утверждения: «Часть N из 23»), «Назад» и «Далее», шаг «Готовы завершить?»; под ней «Сохранить и выйти» без поясняющей строки
// сайта под кнопкой (замечание владельца 01.12.2026: на экране заголовки, данные и кнопки).
// Новый вид (30.11.2026): обе части - карточки без рамки (`HubCard`), полоса прогресса цветом текста (`ProgressLine`), кнопки
// высотой 50 со скруглением 14; красная только «Далее» («Проверить и завершить», «Завершить и получить результат»).
// Сохранение, повторы и конфликт ведёт `AssessmentSession`; уход с экрана придерживает экран (`useLeaveGuard`).
import { useEffect, useRef } from "react";
import { Alert, Platform, StyleSheet, View } from "react-native";

import type { AssessmentAttempt } from "@web/lib/student-assessment-contract";

import { HubCard, ProgressLine, font } from "@/features/hub/parts";
import { useRevealBlock, type PageScroll } from "@/features/learning/page-reveal";
import { AssessmentQuestionView } from "@/features/learning/tests/AssessmentQuestionView";
import type { AssessmentSession, AssessmentUiState } from "@/features/learning/tests/assessment-session";
import { BUTTON_SHAPE } from "@/features/learning/tests/look";
import { assessmentPageCount, assessmentPageSize, firstOpenPage, pageQuestions } from "@/features/learning/tests/paging";
import { isAppNoticeKey, isBlocked, runNotice, type RunNoticeKey } from "@/features/learning/tests/run-notice";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { announce } from "@/ui/a11y";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

export function AssessmentRunner({ session, state, attempt, exitNotice, exitAttempts, onSaveAndExit, onLeaveAnyway, page: pageScroll }: { session: AssessmentSession; state: AssessmentUiState; attempt: AssessmentAttempt; exitNotice: boolean; exitAttempts: number; onSaveAndExit: () => void; onLeaveAnyway: () => void; page: PageScroll }) {
  const { m, t, format } = useLang();
  const { tokens } = useTheme();
  const s = t("tests");
  const questions = attempt.questions;
  const total = questions.length;
  const pageSize = assessmentPageSize(attempt.instrumentKey);
  const pageCount = assessmentPageCount(total, pageSize);
  const answeredCount = questions.filter((q) => state.answers[q.id] !== undefined).length;
  const page = state.page;
  const reviewing = page >= pageCount;
  const completing = state.phase === "completing";
  const locked = completing || state.reloadRequired;
  const heading = reviewing ? s.reviewHeading : attempt.instrumentKey === "english36" ? format(s.taskOf, { n: String(page + 1), total: String(total) }) : format(s.partOf, { n: String(page + 1), parts: String(pageCount) });
  // Веб после «Далее» переводит фокус на заголовок страницы: читалка называет «Часть 3 из 23». На телефоне это объявление.
  const firstHeading = useRef(true);
  useEffect(() => {
    if (firstHeading.current) {
      firstHeading.current = false;
      return;
    }
    announce(heading);
  }, [heading]);

  const status =
    state.reload === "loading" ? s.statusLoadingSaved : state.saveStatus === "saving" ? s.statusSaving : state.saveStatus === "unconfirmed" || state.reloadRequired ? s.statusUnconfirmed : state.saveStatus === "dirty" ? s.statusDirty : s.statusSaved;
  const go = (next: number) => {
    session.goTo(next);
    pageScroll.toTop();
  };
  const select = (questionId: string, optionId: string) => session.select(questionId, optionId);
  const notice = runNotice(state, exitNotice, Platform.OS === "ios");
  // Строки веба берутся из словаря `tests`, строки «ответы ещё не сохранены» и т. п. свои (у телефона есть выходы, которых нет у сайта).
  const noticeText = notice.messages.map((key) => (isAppNoticeKey(key) ? m(key) : s[key]));
  // Читалка узнаёт о сбое сохранения без поиска плашки глазами (на iPhone живые области не работают). Говорится только то, что
  // добавилось: плашка появилась - читается целиком, к ней прибавилась строка («Сначала сохраним ответы…» после попытки выйти) -
  // только эта строка; строки ушли или набор тот же (круг повтора) - молчание.
  const noticeKeys = notice.messages.join("|");
  const announcedKeys = useRef<readonly string[]>([]);
  // Блок сбоя стоит наверху, а «Сохранить и выйти» и «Завершить» внизу (QA 24, N2): блок прокручивается в видимую часть, когда он
  // появился или к нему прибавилась строка, и когда студент нажал выход или «Завершить» и снова получил отказ (строки те же, а
  // нажатия ответа глазами ждут). Один раз на такое событие: круги повтора набор строк не меняют. Только если верх блока выше
  // видимой части (`page-reveal.ts`).
  const block = useRevealBlock(pageScroll);
  const shownExitAttempts = useRef(exitAttempts);
  const wasCompleting = useRef(false);
  useEffect(() => {
    const keys = noticeKeys === "" ? [] : (noticeKeys.split("|") as RunNoticeKey[]);
    const added = keys.filter((key) => !announcedKeys.current.includes(key));
    announcedKeys.current = keys;
    const exitTried = shownExitAttempts.current !== exitAttempts;
    shownExitAttempts.current = exitAttempts;
    const finishFailed = wasCompleting.current && !completing;
    wasCompleting.current = completing;
    if (keys.length === 0) block.hide();
    if (added.length > 0) announce(added.map((key) => (isAppNoticeKey(key) ? m(key) : s[key])).join(" "));
    if (keys.length > 0 && (added.length > 0 || exitTried || finishFailed)) block.show();
  }, [noticeKeys, exitAttempts, completing, block, m, s]);
  // У сайта сбой, который прошёл, говорит живая область строки статуса («Все ответы сохранены»). На iPhone живые области не работают,
  // поэтому, когда ответы наконец сохранились после сбоя, это называет `announce`; на Android живая область делает это сама.
  const failing = isBlocked(state);
  const afterFailure = useRef(false);
  useEffect(() => {
    if (failing) {
      afterFailure.current = true;
      return;
    }
    if (afterFailure.current && state.saveStatus === "saved") {
      afterFailure.current = false;
      if (Platform.OS === "ios") announce(s.statusSaved);
    }
  }, [failing, state.saveStatus, s.statusSaved]);
  // Веб: `window.confirm`; на телефоне системное окно с теми же словами.
  const confirmLoadSaved = () =>
    Alert.alert(s.loadSaved, s.confirmReload, [
      { text: m("assess.replaceCancel"), style: "cancel" },
      { text: m("assess.replaceConfirm"), style: "destructive", onPress: () => void session.loadSaved() },
    ]);

  // «Выйти без сохранения»: окно с теми же словами, что и у «Показать сохранённые ответы» (веб: `window.confirm`).
  const confirmLeave = () =>
    Alert.alert(m("assess.leaveTitle"), m("assess.leaveBody"), [
      { text: m("assess.leaveCancel"), style: "cancel" },
      { text: m("assess.leaveConfirm"), style: "destructive", onPress: onLeaveAnyway },
    ]);

  return (
    <View style={{ gap: 12 }} onLayout={block.onRootLayout} testID="assessment-runner">
      <HubCard style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", columnGap: 16, rowGap: 2 }}>
          <Text variant="body" style={font.rowTitle} testID="assessment-answered">
            {format(s.answeredOf, { count: String(answeredCount), total: String(total) })}
          </Text>
          <Text variant="secondary" tone="text2" style={font.sub} accessibilityLiveRegion="polite" testID="assessment-save-status">
            {status}
          </Text>
        </View>
        <ProgressLine done={answeredCount} total={total} label={format(s.progressAria, { count: String(answeredCount), total: String(total) })} testID="assessment-progress" />
      </HubCard>
      {notice.messages.length > 0 ? (
        <View accessibilityRole="alert" testID="assessment-error" onLayout={block.onBlockLayout} style={{ gap: 8, padding: 12, borderRadius: tokens.radiusItem, borderWidth: 1, borderColor: tokens.error, backgroundColor: tokens.surface }}>
          {noticeText.map((text, i) => (
            <Text key={notice.messages[i]} variant="secondary" tone="error">
              {text}
            </Text>
          ))}
          {notice.actions.includes("loadSaved") ? <Button variant="ghost" label={s.loadSaved} busy={state.reload === "loading"} onPress={confirmLoadSaved} style={BUTTON_SHAPE} testID="assessment-load-saved" /> : null}
          {notice.actions.includes("retrySave") ? <Button variant="ghost" label={s.retrySave} onPress={() => void session.retryNow()} style={BUTTON_SHAPE} testID="assessment-retry-save" /> : null}
          {notice.actions.includes("leaveAnyway") ? <Button variant="ghost" label={m("assess.leaveAnyway")} onPress={confirmLeave} style={BUTTON_SHAPE} testID="assessment-leave-anyway" /> : null}
        </View>
      ) : null}
      <HubCard style={{ padding: 16, gap: 16 }}>
        <Text variant="heading" accessibilityRole="header" testID="assessment-heading" style={font.cardTitle}>
          {heading}
        </Text>
        {reviewing ? (
          <View style={{ gap: 12 }}>
            <Text variant="secondary" tone="text2">
              {answeredCount === total ? s.reviewAllAnswered : format(s.reviewRemaining, { count: String(total - answeredCount) })}
            </Text>
            {answeredCount < total ? <Button variant="ghost" label={s.toFirstUnanswered} onPress={() => go(firstOpenPage(questions, state.answers, pageSize))} style={BUTTON_SHAPE} testID="assessment-first-open" /> : null}
            <Button label={completing ? s.statusSaving : s.completeButton} accessibilityLabel={completing ? s.statusSaving : s.completeButton} busy={completing} disabled={answeredCount < total || state.reloadRequired} onPress={() => void session.complete()} style={BUTTON_SHAPE} testID="assessment-complete" />
          </View>
        ) : (
          <View style={{ gap: 24 }}>
            {pageQuestions(questions, page, pageSize).map((question, offset) => (
              <AssessmentQuestionView key={question.id} question={question} instrumentKey={attempt.instrumentKey} answer={state.answers[question.id]} number={page * pageSize + offset + 1} disabled={locked} onSelect={select} />
            ))}
          </View>
        )}
        <View style={{ flexDirection: "row", gap: 10, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}>
          <Button variant="ghost" label={s.back} disabled={page === 0 || completing} onPress={() => go(page - 1)} style={[BUTTON_SHAPE, { flex: 1 }]} testID="assessment-prev" />
          {!reviewing ? <Button label={page + 1 === pageCount ? s.checkAndFinish : s.next} disabled={completing} onPress={() => go(page + 1)} style={[BUTTON_SHAPE, { flex: 1 }]} testID="assessment-next" /> : null}
        </View>
      </HubCard>
      <Button variant="ghost" label={s.saveAndExit} disabled={locked} onPress={onSaveAndExit} style={BUTTON_SHAPE} testID="assessment-exit" />
    </View>
  );
}
