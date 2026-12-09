import type { Metadata } from "next";

import { ChineseLessonCardView } from "@/components/portal/chinese/ChineseLessonCardView";
import { EmptyIcon } from "@/components/portal/home/HomeParts";
import { getLocale } from "@/lib/i18n";
import { requireChineseLessonPortalActor } from "@/lib/portal/chinese-lesson-access";
import { readChineseLessonCard } from "@/lib/portal/chinese-lesson-source";
import { getPortalStrings } from "@/lib/portal/i18n";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const strings = getPortalStrings("chinese", await getLocale());
  return { title: `${strings.title} — EVO Admissions` };
}

/**
 * Раздел «Китайский» (миграция 417): ближайший бесплатный онлайн-урок и запись на него. Записей прошедших уроков пока
 * нет, поэтому «Записи уроков» честно пусты. Видимость раздела решает `requireChineseLessonPortalActor` (то же правило,
 * что у пункта меню), а ссылку на урок отдаёт база только записавшемуся.
 */
export default async function ChinesePage() {
  const [, locale] = await Promise.all([requireChineseLessonPortalActor(), getLocale()]);
  const strings = getPortalStrings("chinese", locale);
  const result = await readChineseLessonCard();

  return (
    <main className="pt-page">
      <header className="pt-page-header">
        <h1 className="pt-page-title">{strings.title}</h1>
      </header>
      {result.status === "ok" ? (
        <ChineseLessonCardView initial={result.card} locale={locale} />
      ) : (
        <p role="alert" className="pt-alert">{strings.unavailable}</p>
      )}
      <section className="pt-chinese-records" aria-labelledby="chinese-records">
        <h2 id="chinese-records" className="pt-section-title">{strings.recordsHeading}</h2>
        <div className="pt-empty">
          <EmptyIcon name="calendar" />
          <p className="pt-empty-title">{strings.recordsEmptyTitle}</p>
          <p className="pt-empty-body">{strings.recordsEmptyBody}</p>
        </div>
      </section>
    </main>
  );
}
