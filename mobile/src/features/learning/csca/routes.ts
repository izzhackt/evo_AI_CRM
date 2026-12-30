// Переходы внутри раздела CSCA, общие для экранов. «К темам» ведёт к вкладке «Занятия» (темы программы), а не к той, что была
// открыта: слово «темам» обещает именно темы.
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect } from "react";

import type { CscaTarget } from "@web/lib/portal/csca-path";

import { go } from "@/features/portal/navigation";
import { isOnHome } from "@/shell/current-path";

/** Шаг занятий как параметр `step` главной CSCA («lesson:<id>», «test:<id>», «review»). */
function stepParam(target: CscaTarget): string {
  if (target.kind === "lesson") return `lesson:${target.lessonId}`;
  return target.kind === "test" ? `test:${target.formId}` : "review";
}

/** Шаг из параметра `step`; `null`, если параметра нет или он не похож на шаг. */
function stepTarget(value: unknown): CscaTarget | null {
  if (value === "review") return { kind: "review" };
  const [kind, id] = typeof value === "string" ? value.split(":") : [];
  if (kind === "lesson" && id) return { kind, lessonId: id };
  return kind === "test" && id ? { kind, formId: id } : null;
}

/**
 * Открыть шаг поверх главной CSCA. С якорем (`withAnchor`): шаг открывают и из другой вкладки (карточка CSCA в «Учёбе»), и без
 * якоря урок оказывался в стеке CSCA один - стрелка «CSCA» уводила на прошлую вкладку. С якорем под ним главная CSCA.
 */
export function pushStep(target: CscaTarget): void {
  const anchor = { withAnchor: true } as const;
  if (target.kind === "test") router.navigate({ pathname: "/csca/test/[formId]", params: { formId: target.formId } }, anchor);
  else if (target.kind === "lesson") router.navigate({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: target.lessonId } }, anchor);
  else router.navigate("/csca/review", anchor);
}

/**
 * Открыть шаг занятий. С «Главной» сначала открывается главная CSCA с меткой `from=home` (`shell/sections.ts`) и параметром
 * `step`, а она открывает шаг поверх себя: горит «Главная», «Назад» из шага ведёт на главную CSCA, а с неё - на «Главную».
 * Один переход сразу в шаг оставил бы под ним главную CSCA без метки: горела бы «Учёба», и «Назад» уводило бы в неё.
 */
export function openNextStep(target: CscaTarget): void {
  if (isOnHome()) go("/csca", { step: stepParam(target) });
  else pushStep(target);
}

/**
 * Главная CSCA открывает шаг из своего параметра `step` (кнопка на «Главной», `openNextStep`) один раз: параметр сразу
 * убирается, чтобы тот же шаг открылся с «Главной» и в следующий раз.
 */
export function useStepParam(): void {
  const { step } = useLocalSearchParams<{ step?: string }>();
  // Параметр убирает навигация этого экрана: `router.setParams` во время его появления попадает в маршрут вкладки, а не сюда.
  const navigation = useNavigation();
  useEffect(() => {
    const target = stepTarget(step);
    if (!target) return;
    navigation.setParams({ step: undefined } as never);
    pushStep(target);
  }, [navigation, step]);
}

/** Куда вести «назад», когда стека нет (ссылка, перезапуск): к «Занятиям». */
export const CSCA_TOPICS_FALLBACK = "/csca?view=lessons";

/**
 * «К темам»: вернуться к главной раздела на вкладке «Занятия». `dismissTo` разворачивает стек до уже открытой главной (а не
 * кладёт вторую копию поверх урока или теста) и меняет её параметр; если главной в стеке нет, заменяет текущий экран ею.
 */
export function openCscaTopics(): void {
  router.dismissTo({ pathname: "/csca", params: { view: "lessons" } });
}
