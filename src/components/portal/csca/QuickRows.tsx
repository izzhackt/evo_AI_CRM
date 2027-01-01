import Link from "next/link";

import { formatPortalString, type PortalStrings } from "@/lib/portal/i18n";
import type { CscaHome, CscaSubject } from "@/lib/portal/csca";
import { CSCA_SESSIONS_HREF, cscaTargetHref } from "@/lib/portal/csca-path";

type Strings = PortalStrings<"csca">;

function Arrow() {
  return (
    <svg className="cs-quick-arrow" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8h10m0 0-4-4m4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Под главной кнопкой: ошибки к повторению (когда в банке что-то есть) и сколько дней до экзамена (ведёт к сессиям). */
export function QuickRows({ review, exam, subject, strings }: {
  review: CscaHome["review"];
  exam: Readonly<{ label: string; dates: string }> | null;
  subject: CscaSubject;
  strings: Strings;
}) {
  if (review.activeCount === 0 && !exam) return null;
  return (
    <ul className="cs-quick">
      {review.activeCount > 0 ? (
        <li>
          <Link className="cs-quick-row" href={cscaTargetHref({ kind: "review" }, subject)}>
            <span className="cs-quick-text">
              <span className="cs-quick-title">{strings.reviewHeading}</span>
              <span className="cs-quick-note">{formatPortalString(strings.reviewDue, { count: String(review.dueCount) })}</span>
            </span>
            <Arrow />
          </Link>
        </li>
      ) : null}
      {exam ? (
        <li>
          <Link className="cs-quick-row" href={CSCA_SESSIONS_HREF}>
            <span className="cs-quick-text">
              <span className="cs-quick-title">{exam.label}</span>
              <span className="cs-quick-note">{exam.dates}</span>
            </span>
            <Arrow />
          </Link>
        </li>
      ) : null}
    </ul>
  );
}
