import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";

import { CscaLessonsView } from "@/components/portal/csca/LessonsView";
import { CscaOverview } from "@/components/portal/csca/Overview";
import { SessionPicker } from "@/components/portal/csca/SessionPicker";
import { SubjectPicker } from "@/components/portal/csca/SubjectPicker";
import { sessionLabels } from "@/components/portal/csca/session-labels";
import { EmptyIcon } from "@/components/portal/home/HomeParts";
import { getLocale } from "@/lib/i18n";
import { getPortalStrings } from "@/lib/portal/i18n";
import { CSCA_SUBJECT_COOKIE, cscaDayLabel, cscaSubjectFromValue } from "@/lib/portal/csca";
import { CSCA_OVERVIEW } from "@/lib/portal/csca-overview";
import { requireCscaStudentPortalActor } from "@/lib/portal/csca-access";
import { cscaTabFromParam } from "@/lib/portal/csca-path";
import { readCscaHome, readCscaSubjects } from "@/lib/portal/csca-source";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const strings = getPortalStrings("csca", await getLocale());
  return { title: `${strings.title} · EVO Admissions` };
}

/**
 * «CSCA» (S5.1; 31.12.2026 по словам владельца «чтобы они прям учились»): заголовок и две вкладки-ссылки. Первая и по
 * умолчанию «Занятия» (путь и кнопка «Продолжить», learning_track_home_v1); «Об экзамене» (?view=about) — обзор из
 * src/content/csca/overview.json и календарь сессий csca.cn (обзор статичен и виден, даже если занятия не загрузились).
 * Прежняя ссылка ?view=lessons открывает «Занятия». Предмет выбирается в ?subject= и запоминается в cookie; показываются
 * только открытые предметы (learning_csca_tracks_v1).
 */
export default async function CscaHomePage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ view?: string; subject?: string }> }>) {
  await requireCscaStudentPortalActor();
  const [locale, params, cookieStore] = await Promise.all([getLocale(), searchParams, cookies()]);
  const view = cscaTabFromParam(params.view);
  // «Об экзамене» всегда по математике: сессии общие, а цель ученика лежит в ней.
  const wanted = view === "about" ? "math"
    : cscaSubjectFromValue(params.subject ?? cookieStore.get(CSCA_SUBJECT_COOKIE)?.value) ?? "math";
  const [openSubjects, wantedHome, mathHome] = await Promise.all([
    readCscaSubjects(),
    readCscaHome(wanted).catch(() => null),
    wanted === "math" ? null : readCscaHome("math").catch(() => null),
  ]);
  // Список не прочитался: на главной остаётся одна математика, как до выбора предметов (404 здесь нет).
  const subjects = openSubjects ?? ["math"];
  const subject = subjects.includes(wanted) ? wanted : "math";
  const home = wanted === "math" ? wantedHome
    : subject === "math" ? mathHome
      // Дата экзамена в строке под кнопкой одна для всех предметов.
      : wantedHome && { ...wantedHome, targetSessionKey: mathHome?.targetSessionKey ?? null };
  const strings = getPortalStrings("csca", locale);
  const track = home?.modules[0] ?? null;
  const sessionsShown = home !== null && track !== null && home.sessions.length > 0;

  return (
    <main className="pt-page cs-page">
      <header className="cs-head">
        <h1 id="cs-title" className="cs-head-title">{CSCA_OVERVIEW.exam.short}</h1>
        <p className="cs-head-name" lang="en">{CSCA_OVERVIEW.exam.nameEn}</p>
      </header>

      <nav className="cs-tabs" aria-label={strings.tabsLabel}>
        <Link className="cs-tab" href="/portal/csca" aria-current={view === "lessons" ? "true" : undefined}>
          {strings["tab.lessons"]}
        </Link>
        <Link className="cs-tab" href="/portal/csca?view=about" aria-current={view === "about" ? "true" : undefined}>
          {strings["tab.about"]}
        </Link>
      </nav>

      {/* Выбор предмета стоит и при ошибке или пустом предмете: иначе запомненный предмет запер бы ученика. */}
      {view === "lessons" ? <SubjectPicker subjects={subjects} current={subject} strings={strings} /> : null}

      {view === "about" ? (
        <CscaOverview
          locale={locale}
          sessionsShown={sessionsShown}
          openSubjects={subjects}
          sessions={home && sessionsShown ? (
            <SessionPicker
              sessions={home.sessions}
              labels={sessionLabels(home.sessions, locale, strings, { serverNow: home.serverNow, today: home.today })}
              verifiedLabel={cscaDayLabel(home.sessions.map((session) => session.verifiedOn).sort().at(-1) ?? home.today, locale, true)}
              initialTarget={home.targetSessionKey}
              today={home.today}
              strings={strings}
            />
          ) : null}
          strings={strings}
        />
      ) : home === null ? (
        <p role="alert" className="pt-alert">{strings.unavailable}</p>
      ) : track === null ? (
        <div className="pt-empty">
          <EmptyIcon name="csca" />
          <p className="pt-empty-title">{strings.emptyTitle}</p>
          <p className="pt-empty-body">{strings.emptyBody}</p>
        </div>
      ) : (
        <CscaLessonsView home={home} subject={subject} locale={locale} strings={strings} />
      )}

      <footer className="cs-own">
        <p>{strings.ownWork}</p>
        <Link className="pt-link" href="/portal/csca/licenses">{strings.licensesLink}</Link>
        {track ? (
          <a className="pt-link" href={track.metadata.syllabus_url} target="_blank" rel="noopener noreferrer">
            {strings.syllabusLink}
          </a>
        ) : null}
      </footer>
    </main>
  );
}
