"use client";

import Link from "next/link";

import { EmptyState, WidgetCard } from "@/components/kit";
import { ChineseLessonForm } from "@/components/staff/marketing-next/ChineseLessonForm";
import { ChineseLessonRecordings } from "@/components/staff/marketing-next/ChineseLessonRecordings";
import type { MarketingChineseBody } from "@/components/staff/marketing-next/marketing-next-types";
import { chineseLessonWhen, type ChineseLessonStaffSignup } from "@/lib/portal/chinese-lesson";

const SIGNED_AT = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Bishkek", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Куда ведёт имя: лид (не клиент) или студент с делом; без ссылки имя остаётся текстом. */
function profileHref(item: ChineseLessonStaffSignup): string | null {
  if (item.leadId) return `/profile?id=${encodeURIComponent(item.leadId)}`;
  if (item.caseId) return `/profile?case=${encodeURIComponent(item.caseId)}`;
  return null;
}

function Signups({ staff }: Readonly<{ staff: Extract<MarketingChineseBody["read"], { ok: true }>["staff"] }>) {
  const { count, items } = staff.signups;
  if (count === 0) return <EmptyState title="Пока никто не записался" />;
  return (
    <ul className="grid gap-1" aria-label="Записавшиеся на урок">
      {items.map((item) => {
        const href = profileHref(item);
        return (
          <li key={`${item.leadId ?? item.caseId ?? item.name}-${item.signedUpAt}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
            <span className="t-body-compact">
              {href ? <Link href={href} className="underline underline-offset-4">{item.name}</Link> : item.name}
              {item.isClient ? <span className="text-fg-3"> · клиент</span> : null}
            </span>
            <span className="t-meta text-fg-3 tabular-nums">{SIGNED_AT.format(new Date(item.signedUpAt))}</span>
          </li>
        );
      })}
      {count > items.length ? <li className="t-meta text-fg-3">Показаны последние {items.length} из {count}.</li> : null}
    </ul>
  );
}

/** Вкладка «Китайский»: следующий урок (задать, поправить, снять) и записавшиеся. Читает страница; здесь только вёрстка набора. */
export function ChineseLessonNext({ body }: Readonly<{ body: MarketingChineseBody }>) {
  if (!body.read.ok) {
    return (
      <WidgetCard title="Китайский">
        <p role="alert" className="t-body-compact text-danger">
          {body.read.reason === "forbidden" ? "Нет права открыть этот раздел." : "Не удалось загрузить урок."}{" "}
          {body.read.reason === "unavailable" ? <Link href={body.retryHref} className="underline underline-offset-4">Повторить</Link> : null}
        </p>
      </WidgetCard>
    );
  }
  const { staff } = body.read;
  const lesson = staff.lesson;
  return (
    <div className="grid gap-4 @4xl:grid-cols-2" data-testid="marketing-chinese">
      <WidgetCard title="Следующий урок" help="Студенты Портала видят урок, пока он идёт и три часа после начала. Ссылку получает только записавшийся.">
        {lesson ? <p className="t-body-compact mb-4">{chineseLessonWhen(lesson.startsAt, "ru")}{lesson.past ? " · урок уже идёт или прошёл" : ""}</p> : null}
        <ChineseLessonForm key={lesson ? `${lesson.id}:${lesson.startsAt}:${lesson.joinUrl}:${lesson.title ?? ""}` : "none"} lesson={lesson} />
      </WidgetCard>
      <WidgetCard title={`Записались: ${staff.signups.count}`}>
        <Signups staff={staff} />
      </WidgetCard>
      <WidgetCard title="Записи уроков" className="@4xl:col-span-2">
        <ChineseLessonRecordings recordings={staff.recordings} />
      </WidgetCard>
    </div>
  );
}
