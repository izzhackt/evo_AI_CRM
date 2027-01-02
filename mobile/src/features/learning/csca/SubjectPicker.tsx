// Выбор предмета над путём (веб: components/portal/csca/SubjectPicker.tsx): только открытые предметы, один выбор.
import type { CscaSubject } from "@web/lib/portal/csca";

import { useLang } from "@/i18n/LangProvider";
import { Segmented } from "@/ui/Segmented";

export function SubjectPicker({ subjects, current, onPick }: { subjects: readonly CscaSubject[]; current: CscaSubject; onPick: (subject: CscaSubject) => void }) {
  const c = useLang().t("csca");
  if (subjects.length < 2) return null;
  return (
    <Segmented
      value={current}
      onChange={onPick}
      accessibilityLabel={c.subjectPickerLabel}
      options={subjects.map((subject) => ({ value: subject, label: c[`subjectName.${subject}`] }))}
      testIDPrefix="csca-subject"
    />
  );
}
