// Какой предмет показан на главной CSCA (веб: `?subject=` и cookie): из параметра `subject`, иначе запомненный на телефоне,
// иначе математика. Закрытый или неизвестный предмет даёт математику. Шаг из параметра `step` (кнопка «Главной») только по
// математике.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";

import { cscaSubjectFromValue, type CscaSubject } from "@web/lib/portal/csca";

import { useCscaSubjects } from "@/features/learning/queries";

export const CSCA_SUBJECT_STORAGE_KEY = "evo.csca.subject";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function useCscaSubjectChoice(params: { subject?: string | string[]; step?: string | string[] }) {
  const param = first(params.subject);
  const step = first(params.step);
  const query = useCscaSubjects();
  const subjects: readonly CscaSubject[] = query.data ?? ["math"];
  const [wanted, setWanted] = useState<CscaSubject | null>(() => (step ? "math" : cscaSubjectFromValue(param)));
  // Новая ссылка на уже открытый раздел: подстраиваемся прямо при отрисовке, без эффекта.
  const [seen, setSeen] = useState({ param, step });
  if (seen.param !== param || seen.step !== step) {
    setSeen({ param, step });
    const next = step && step !== seen.step ? "math" : param !== seen.param ? cscaSubjectFromValue(param) : null;
    if (next) setWanted(next);
  }
  useEffect(() => {
    if (wanted !== null) return;
    let alive = true;
    void AsyncStorage.getItem(CSCA_SUBJECT_STORAGE_KEY)
      .then((saved) => {
        const restored = cscaSubjectFromValue(saved);
        if (alive && restored) setWanted((now) => now ?? restored);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [wanted]);
  const pick = useCallback((next: CscaSubject) => {
    setWanted(next);
    router.setParams({ subject: next });
    void AsyncStorage.setItem(CSCA_SUBJECT_STORAGE_KEY, next).catch(() => undefined);
  }, []);
  return {
    subject: wanted !== null && subjects.includes(wanted) ? wanted : ("math" as CscaSubject),
    subjects,
    pick,
    // Список открытых предметов ещё идёт, а выбран не математика: ждём, чтобы не мелькнула чужая математика.
    pending: wanted !== null && wanted !== "math" && query.isPending,
    refetch: query.refetch,
  };
}
