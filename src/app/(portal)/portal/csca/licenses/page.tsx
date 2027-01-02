import type { Metadata } from "next";
import Link from "next/link";

import { getLocale } from "@/lib/i18n";
import { requireCscaStudentPortalActor } from "@/lib/portal/csca-access";
import { CSCA_CC_BY_URL, cscaTextbooks } from "@/lib/portal/csca-credits";
import { CSCA_OVERVIEW_PHOTOS } from "@/lib/portal/csca-overview";
import { readCscaSubjects } from "@/lib/portal/csca-source";
import { getPortalStrings } from "@/lib/portal/i18n";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const strings = getPortalStrings("csca", await getLocale());
  return { title: `${strings.licensesTitle} · ${strings.title} · EVO Admissions` };
}

/** «Лицензии и источники» CSCA (как экран приложения): авторы учебников открытых предметов, формулы, шрифты, фото. */
export default async function CscaLicensesPage() {
  await requireCscaStudentPortalActor();
  const [locale, subjects] = await Promise.all([getLocale(), readCscaSubjects()]);
  const strings = getPortalStrings("csca", locale);
  const books = cscaTextbooks(subjects ?? ["math"]);

  return (
    <main className="pt-page cs-page">
      <header className="cs-lesson-header">
        <p className="cs-back-row">
          <Link className="cs-back" href="/portal/csca">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M10 3.5 5.5 8 10 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {strings.backToHome}
          </Link>
        </p>
        <h1 className="pt-page-title">{strings.licensesTitle}</h1>
      </header>
      <ul className="cs-credits">
        <li>{strings["credits.own"]}</li>
        {books.length > 0 ? (
          <li>
            <p>{strings["credits.adapted"]}</p>
            {books.map((book) => (
              <p key={book.url} lang="en">
                <a className="pt-link" href={book.url} target="_blank" rel="noopener noreferrer">{book.title}</a>
                : {book.authors}. {book.publisher}.{" "}
                <a className="pt-link" href={CSCA_CC_BY_URL} target="_blank" rel="noopener noreferrer">{book.licence}</a>
              </p>
            ))}
          </li>
        ) : null}
        <li>{strings["license.katex"]}</li>
        <li>{strings["license.fonts"]}</li>
        <li>
          <p>{strings["license.photos"]}</p>
          {CSCA_OVERVIEW_PHOTOS.map((photo) => (
            <p key={photo.key}>
              <a className="pt-link" href={photo.sourceUrl} target="_blank" rel="noopener noreferrer">
                {photo.author}: {photo.licence}
              </a>
            </p>
          ))}
        </li>
      </ul>
    </main>
  );
}
