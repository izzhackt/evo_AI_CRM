import type { Metadata } from "next";

import { ChineseLessonCardView } from "@/components/portal/chinese/ChineseLessonCardView";
import { getLocale } from "@/lib/i18n";
import { chineseRecordingDate } from "@/lib/portal/chinese-lesson";
import { requireChineseLessonPortalActor } from "@/lib/portal/chinese-lesson-access";
import { readChineseLessonCard } from "@/lib/portal/chinese-lesson-source";
import { getPortalStrings } from "@/lib/portal/i18n";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const strings = getPortalStrings("chinese", await getLocale());
  return { title: `${strings.title} — EVO Admissions` };
}

/**
 * Раздел «Китайский» (миграция 417): ближайший бесплатный онлайн-урок и запись на него, ниже «Записи уроков» (422): ссылки,
 * которые задаёт администратор; пока их нет, раздела на странице нет. Видимость раздела решает `requireChineseLessonPortalActor` (то же правило,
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
      {result.status === "ok" && result.card.recordings.length > 0 ? (
        <section className="pt-chinese-records" aria-labelledby="chinese-records">
          <h2 id="chinese-records" className="pt-section-title">{strings.recordsHeading}</h2>
          <ul className="pt-chinese-record-list">
            {result.card.recordings.map((item) => (
              <li key={item.id}>
                <a className="pt-chinese-record" href={item.url} target="_blank" rel="noopener noreferrer">
                  <span className="pt-chinese-record-text">
                    <span className="pt-chinese-record-title">{item.title}</span>
                    <span className="pt-data pt-chinese-record-date">{chineseRecordingDate(item.addedAt, locale)}</span>
                  </span>
                  <span className="pt-chinese-record-arrow" aria-hidden="true">→</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
