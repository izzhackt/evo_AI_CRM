"use client";

import Link from "next/link";

import { CSCA_SUBJECT_COOKIE, type CscaSubject } from "@/lib/portal/csca";
import { cscaHomeHref } from "@/lib/portal/csca-path";
import type { PortalStrings } from "@/lib/portal/i18n";

/** Выбор предмета над путём (31.12.2026): только открытые предметы; выбранный запоминается на год. */
export function SubjectPicker({ subjects, current, strings }: {
  subjects: readonly CscaSubject[];
  current: CscaSubject;
  strings: PortalStrings<"csca">;
}) {
  if (subjects.length < 2) return null;
  return (
    <nav className="cs-subjects" aria-label={strings.subjectPickerLabel}>
      {subjects.map((subject) => (
        <Link
          key={subject}
          className="cs-subject"
          href={cscaHomeHref(subject)}
          aria-current={subject === current ? "true" : undefined}
          onClick={() => { document.cookie = `${CSCA_SUBJECT_COOKIE}=${subject}; path=/portal; max-age=31536000; samesite=lax`; }}
        >
          {strings[`subjectName.${subject}`]}
        </Link>
      ))}
    </nav>
  );
}
