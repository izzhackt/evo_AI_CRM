import Link from "next/link";

import { EmptyState } from "@/components/kit";
import type { ChineseLessonStaffSignup } from "@/lib/portal/chinese-lesson";

const SIGNED_AT = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Bishkek", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Куда ведёт имя: лид (не клиент) или студент с делом; без ссылки имя остаётся текстом. */
function profileHref(item: ChineseLessonStaffSignup): string | null {
  if (item.leadId) return `/profile?id=${encodeURIComponent(item.leadId)}`;
  if (item.caseId) return `/profile?case=${encodeURIComponent(item.caseId)}`;
  return null;
}

/** Записавшиеся на урок или курс китайского: имя (ссылка на лида или дело), «клиент» или «лид закрыт», когда записался. */
export function ChineseSignups({ signups, label }: Readonly<{ signups: Readonly<{ count: number; items: readonly (ChineseLessonStaffSignup & Readonly<{ leadClosed?: boolean }>)[] }>; label: string }>) {
  const { count, items } = signups;
  if (count === 0) return <EmptyState title="Пока никто не записался" />;
  return (
    <ul className="grid gap-1" aria-label={label}>
      {items.map((item) => {
        const href = profileHref(item);
        return (
          <li key={`${item.leadId ?? item.caseId ?? item.name}-${item.signedUpAt}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
            <span className="t-body-compact">
              {href ? <Link href={href} className="underline underline-offset-4">{item.name}</Link> : item.name}
              {item.isClient ? <span className="text-fg-3"> · клиент</span> : null}
              {item.leadClosed ? <span className="text-fg-3"> · лид закрыт</span> : null}
            </span>
            <span className="t-meta text-fg-3 tabular-nums">{SIGNED_AT.format(new Date(item.signedUpAt))}</span>
          </li>
        );
      })}
      {count > items.length ? <li className="t-meta text-fg-3">Показаны последние {items.length} из {count}.</li> : null}
    </ul>
  );
}
