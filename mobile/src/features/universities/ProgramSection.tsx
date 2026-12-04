// «Программы вуза» на странице вуза (веб: раздел в Detail.tsx): подбор с карточками, окно программы с кнопкой
// «Добавить в мои программы». Прежде все программы шли подряд полными карточками, у UTM их 270, у Universiti Malaya 252,
// у вузов Китая до 77: «километровый список», который владелец отверг 10.11.2026.
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";

import type { StudentUniversityDetail } from "@web/lib/portal/university-index";

import { SectionHeading } from "@/features/hub/parts";
import { preparationHref } from "@/features/preparations/routes";
import { useLang } from "@/i18n/LangProvider";

import type { UniversityStrings } from "./model";
import { ProgramDialog } from "./ProgramDialog";
import { ProgramPicker } from "./ProgramPicker";
import { ProgramSelect } from "./ProgramSelect";
import { programOptions, programRows } from "./program-model";

/** Если окно не сообщило, что закрылось (на iOS это `onDismiss`), на экран программы переходим по таймеру: после выбора студент не остаётся ни с чем. */
const FOLLOW_FALLBACK_MS = Platform.OS === "ios" ? 900 : 50;

export function ProgramSection({ detail, strings, onRefresh }: { detail: StudentUniversityDetail; strings: UniversityStrings; onRefresh: () => void }) {
  const { lang } = useLang();
  const content = detail.university.content;
  const rows = useMemo(() => programRows(content.programs), [content.programs]);
  const options = useMemo(() => programOptions(rows, content, strings), [rows, content, strings]);
  const [openId, setOpenId] = useState<string | null>(null);
  // Какая программа открыта сейчас. Читается из обработчиков, которые могут сработать позже отрисовки (выбор заканчивается через
  // секунды), поэтому не только состояние. Уход с экрана тоже закрывает окно.
  const openRef = useRef<string | null>(null);
  const show = useCallback((id: string | null) => {
    openRef.current = id;
    setOpenId(id);
  }, []);
  const open = rows.find((row) => row.program.id === openId) ?? null;
  // Открытая программа пропала из карточки вуза (её опубликовали заново без неё): окно закрылось само, поэтому и «какая программа открыта»
  // сбрасывается здесь, а не только кнопкой закрытия. Иначе запоздавший выбор открыл бы страницу, а вернувшаяся в карточку программа
  // открыла бы окно сама.
  if (openId !== null && open === null) setOpenId(null);
  useEffect(() => {
    openRef.current = open === null ? null : open.program.id;
  }, [open]);

  // К странице программы ведут два пути: после добавления и кнопка «Открыть» у уже добавленной программы. И там и там окно закрывается,
  // и только потом открывается страница: нативное окно iOS, ещё уезжающее вниз, не даёт показать следующий экран (страница
  // открывалась бы ПОД ним). Переход один раз, по `onDismiss` окна или по таймеру, что раньше.
  const follow = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const applicationId = follow.current;
    follow.current = null;
    // Окно другой программы уже открылось (запасной таймер прежней сработал позже, а `onDismiss` не пришёл): страницу прежней не открываем.
    if (applicationId !== null && openRef.current === null) router.push(preparationHref(applicationId));
  }, []);
  useEffect(
    () => () => {
      openRef.current = null;
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const openApplication = useCallback(
    (programId: string, applicationId: string) => {
      // Окно этой программы уже закрыто (студент закрыл его, пока выбор шёл): выбор сохранён и списки перечитаны, но страница программы
      // из чужого места не открывается. На iPhone содержимое окна живёт до его `onDismiss`, около 0,4 с после закрытия, поэтому
      // «жив ли экран» ничего не говорит: считается, открыто ли окно именно этой программы.
      if (openRef.current !== programId) return;
      follow.current = applicationId;
      show(null);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(flush, FOLLOW_FALLBACK_MS);
    },
    [flush, show],
  );

  return (
    <View style={{ gap: 10 }}>
      {/* Заголовок 19 жирным, как у секций нового вида; число программ - в сводке подбора («12 программ»), у заголовка его нет. */}
      <SectionHeading title={strings.programsHeading} />
      {/* Абзаца «Новые программы в «Мои программы» открывает куратор при активном сопровождении… Запишитесь на консультацию выше.» над
          списком нет (решение владельца 02.12.2026): у студента, которому выбор закрыт, раздел остаётся списком программ, а на программах
          нет кнопки «Добавить» (`ProgramSelect`). Строка `preparations.caseIneligible` остаётся в словаре веба, где её показывают. */}
      <ProgramPicker rows={rows} options={options} strings={strings} lang={lang} onOpen={show} />
      <ProgramDialog row={open} strings={strings} onClose={() => show(null)} onDismiss={flush}>
        {(row) => (
          <ProgramSelect program={row.program} detail={detail} onOpenApplication={(applicationId) => openApplication(row.program.id, applicationId)} onRefresh={onRefresh} />
        )}
      </ProgramDialog>
    </View>
  );
}
