// Модель вкладки «Учёба» (новый вид, 30.11.2026): чистые функции без React. Карточка CSCA, строка «Уроки английского» и строки
// тестов считаются из тех же чтений, что у самих разделов (главная CSCA, модули английского, каталог тестов): своих данных нет.
import { daysBetween, type CscaHome } from "@web/lib/portal/csca";
import { formatPortalString, type PortalStrings } from "@web/lib/portal/i18n";
import type { LearningModule } from "@web/lib/portal/learning";
import type { AssessmentCatalog, StudentAssessmentKey } from "@web/lib/student-assessment-contract";

import { cscaOnLabelSafe } from "@/features/learning/csca/format";
import { dayUnit, nearestSession, nextStepModel, type CscaLang, type NextStepTarget } from "@/features/learning/csca/home-model";

/** Строки приложения, которые карточке нужны сверх словаря CSCA веба: «Экзамен {date}», «{unit} до экзамена», «Пройдено тем: …». */
export type CscaStudyWords = Readonly<{ exam: string; toExam: string; topicsDone: string }>;

export type CscaStudyView = Readonly<{
  /** «Экзамен 14 ноября»; будущих сессий нет - «Даты не опубликованы». */
  examLine: string;
  /** Крупное число и подпись под ним («29», «дней до экзамена»); в день экзамена «Сегодня» без подписи; без сессии - нет. */
  countdown: Readonly<{ value: string; label: string | null }> | null;
  /** Текущий этап плана: модуль программы со следующим уроком («Модуль 2 · Функции») или сам следующий шаг (тест, повторение). */
  stage: string;
  /** Темы с пройденным уроком из всех тем программы (та же доля, что у плитки «Темы» в разделе). */
  done: number;
  total: number;
  /** «Пройдено тем: 1 из 28». */
  doneLabel: string;
  /** Куда ведёт главная кнопка: следующий шаг раздела; шагов нет - `null` (кнопка открывает «Занятия»). */
  next: NextStepTarget | null;
  /** Подпись главной кнопки - та же, что у «Следующего шага» в разделе («Начать тест», «Продолжить»…); шагов нет - «Продолжить». */
  actionLabel: string;
  /** «Повторить ошибки» только когда на сегодня есть что повторять и главная кнопка ведёт не туда же. */
  showReview: boolean;
}>;

export function cscaStudyView(home: CscaHome, lang: CscaLang, c: PortalStrings<"csca">, words: CscaStudyWords): CscaStudyView {
  // Та же сессия, что у карточки CSCA на «Главной» и плитки «Ближайший экзамен» (веб `nearestCscaSession`): одно число дней везде.
  const session = nearestSession(home);
  const days = session ? daysBetween(home.today, session.examFrom) : null;
  const examLine = session ? formatPortalString(words.exam, { date: cscaOnLabelSafe(session.examFrom, lang) }) : c["tile.examNone"];
  const countdown = days === null ? null : days === 0 ? { value: c["tile.examToday"], label: null } : { value: String(days), label: formatPortalString(words.toExam, { unit: dayUnit(days, lang, c) }) };
  const step = nextStepModel(home, lang, c);
  const next = home.nextStep;
  // Этап - модуль программы, где лежит тема следующего урока; у теста и повторения своего модуля нет, этап - сам шаг.
  const topic = next?.kind === "lesson" ? home.topics.find((entry) => entry.topicKey === next.topicKey) : undefined;
  const section = topic ? home.modules[0]?.metadata.sections.find((entry) => entry.section === topic.metadata.section) : undefined;
  const done = home.topics.filter((topic) => topic.lessonCompleted).length;
  const total = home.topics.length;
  return {
    examLine,
    countdown,
    stage: section ? `${formatPortalString(c.sectionLabel, { n: String(section.section) })} · ${lang === "ky" ? section.title_ky : section.title_ru}` : step.title,
    done,
    total,
    doneLabel: formatPortalString(words.topicsDone, { done: String(done), total: String(total) }),
    next: step.action?.target ?? null,
    actionLabel: step.action?.label ?? c.continue,
    showReview: home.review.dueCount > 0 && step.action?.target.kind !== "review",
  };
}

/** Уроки английского всех модулей вместе: строка «Пройдено уроков: N из M» на «Учёбе». */
export function englishTotals(modules: readonly Pick<LearningModule, "lessonsCompleted" | "lessonsTotal">[]): Readonly<{ done: number; total: number }> {
  return modules.reduce((sum, module) => ({ done: sum.done + module.lessonsCompleted, total: sum.total + module.lessonsTotal }), { done: 0, total: 0 });
}

export type StudyTestRow = Readonly<{
  key: StudentAssessmentKey;
  title: string;
  /** «В процессе · 5 из 36», «Не начат» или «Завершён». */
  status: string;
  state: "draft" | "done" | "new";
  action: string;
  /** Попытка, которую открывает «Открыть результат»; у «Начать» и «Продолжить» её нет (тест сам продолжит черновик). */
  attemptId: string | null;
}>;

/**
 * Тесты, которых нет в блоке «Тесты» на «Учёбе»: профориентация (тест интересов ORVIS) живёт в «Профессиях» во вкладке «Ещё»
 * (замечание шефа 02.12.2026). Сам тест остаётся в «Все тесты»: когда доступен подбор с Эви, «Профессии» показывают Эви, а не
 * карточку теста, и к тесту ведёт только каталог «Тестов» (решение владельца 17.11.2026).
 */
export const STUDY_HIDDEN_TESTS: readonly StudentAssessmentKey[] = ["orvis92"];

/** Строки тестов как карточки каталога «Тестов»: черновик продолжают, завершённый открывают результатом, новый начинают. */
export function studyTestRows(catalog: AssessmentCatalog, s: PortalStrings<"tests">): StudyTestRow[] {
  return catalog.instruments.filter((instrument) => !STUDY_HIDDEN_TESTS.includes(instrument.instrumentKey)).map((instrument) => {
    const draft = instrument.draftAttemptId ? catalog.attempts.find((attempt) => attempt.attemptId === instrument.draftAttemptId) : undefined;
    const completed = instrument.latestCompletedAttemptId;
    const base = { key: instrument.instrumentKey, title: instrument.metadata.title };
    if (draft) return { ...base, status: formatPortalString(s.cardDraft, { answered: String(draft.answeredCount), total: String(draft.questionCount) }), state: "draft", action: s.cardContinue, attemptId: null };
    if (completed) return { ...base, status: s.cardCompleted, state: "done", action: s.cardOpenResult, attemptId: completed };
    return { ...base, status: s.cardNew, state: "new", action: s.cardStart, attemptId: null };
  });
}
