import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";

import { Icon } from "@/components/icons";
import { UNIVERSITY_LEVEL_LABELS, type UniversityContent, type UniversityProgram } from "@/lib/platform-university-catalog";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { studyCountryName } from "@/lib/study-countries";
import { universityFormWorkspace } from "@/lib/v3/wording";
import { formatCatalogueDay, programsWord } from "@/lib/v3/university-view";

import { UniversityPhoto as Photo } from "./UniversityPhoto";

/*
 * Карточка университета у сотрудников (предпросмотр черновика у Admin, общие части страницы вуза): программы, затем
 * «Об университете»; фото — меньше и сбоку, с одной строкой авторства. Выбирают университет и программу, наборов в
 * каталоге нет.
 */

const DATE = "font-mono tabular-nums";
const QUIET_LINK = "inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/** Страны единого списка называются по `study-countries.json`; остальные карточки каталога (PL, CY и др.) по ICU. */
export function universityCountry(code: string) {
  const known = studyCountryName(code, "ru");
  if (known) return known;
  try { return new Intl.DisplayNames(["ru"], { type: "region" }).of(code) ?? code; } catch { return code; }
}

function Source({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 t-body-compact font-medium text-accent-text underline underline-offset-4 hover:text-fg">
      {children}<span className="sr-only"> (в новой вкладке)</span>
    </a>
  );
}

/* ------------------------------------------------------- Страница вуза */

function Program({ program }: { program: UniversityProgram }) {
  return (
    <article className="py-4" data-program={program.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="t-item min-w-0 text-fg">{program.title}</h3>
        <Source href={program.sourceUrl}>Страница программы</Source>
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-0.5 t-meta text-fg-2">
        <div><dt className="sr-only">Уровень</dt><dd>{UNIVERSITY_LEVEL_LABELS[program.level]}</dd></div>
        {program.duration ? <div className="flex gap-1"><dt className="text-fg-3 after:content-[':']">Длительность</dt><dd>{program.duration}</dd></div> : null}
        {program.language ? <div className="flex gap-1"><dt className="text-fg-3 after:content-[':']">Язык обучения</dt><dd>{program.language}</dd></div> : null}
      </dl>
      <p className="mt-2 max-w-[70ch] t-body-compact text-fg-2">{program.summary}</p>
    </article>
  );
}

/**
 * Содержание карточки университета — страница вуза и предпросмотр черновика
 * у Admin: сначала программы и наборы, затем «Об университете»; фото — сбоку
 * (от 56rem своего контейнера) или последним в стопке.
 */
/** «Малайзия · Johor Bahru · 3 программы» — место и размер вуза одной строкой. */
export function UniversityPlace({ content }: { content: UniversityContent }) {
  return (
    <>
      {universityCountry(content.country)}{content.city ? ` · ${content.city}` : ""} · <span className="tabular-nums">{content.programs.length}</span> {programsWord(content.programs.length)}
    </>
  );
}

/**
 * Карточка вуза. `placeInHeader` — страница вуза ставит строку места сразу
 * под заголовком (`PartShell meta`): название и место читаются одним целым,
 * тихие ссылки Admin — после них. Проверка черновика заголовка вуза не
 * имеет, и строка остаётся здесь.
 */
export function UniversityContentView({ content, now, placeInHeader = false }: { content: UniversityContent; now: Date; placeInHeader?: boolean }) {
  const today = dayInOrganizationTimezone(now);
  return (
    <div className="@container/university">
      <div className="grid gap-x-8 gap-y-6 @min-[56rem]/university:grid-cols-[minmax(0,1fr)_17rem] @min-[56rem]/university:items-start">
        <div className="min-w-0 space-y-6">
          {placeInHeader ? null : <p className="t-body-compact text-fg-2"><UniversityPlace content={content} /></p>}
          <section aria-labelledby="university-programs">
            <h2 id="university-programs" className="t-section text-fg">Программы</h2>
            <div className="mt-1 divide-y divide-border border-b border-border">
              {content.programs.map((program) => <Program key={program.id} program={program} />)}
            </div>
          </section>
          <section aria-labelledby="university-about">
            <h2 id="university-about" className="t-section text-fg">Об университете</h2>
            <p className="mt-2 max-w-[70ch] t-body text-fg">{content.overview}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-5">
              <Source href={content.websiteUrl}>Сайт учебного заведения</Source>
              <Source href={content.sourceUrl}>Основной источник карточки</Source>
              <span className="t-meta text-fg-3">Карточка проверена <time dateTime={content.verifiedOn} className={DATE}>{formatCatalogueDay(content.verifiedOn, today)}</time></span>
            </div>
          </section>
        </div>
        <aside aria-label="Фото кампуса" className="min-w-0 @max-[56rem]/university:max-w-80">
          <Photo content={content} variant="side" />
        </aside>
      </div>
    </div>
  );
}

/** Возврат к каталогу над заголовком страницы вуза. */
export function UniversityBackLink() {
  return (
    <IntentPrefetchLink href="/universities" className="inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4">
      <Icon name="arrow-left" size={16} />Все университеты
    </IntentPrefetchLink>
  );
}

/**
 * Управление каталогом Admin на странице вуза — тихие ссылки: это редкая
 * задача, не главное действие. Цель нажатия — 44 px, а видимый зазор на
 * телефоне меньше: поле ссылки заходит в воздух над и под строкой.
 */
export function UniversityManageLinks({ id, formsHref }: { id: string; formsHref?: string }) {
  return (
    <div className="flex flex-wrap gap-x-4 max-sm:-my-2">
      {formsHref ? <IntentPrefetchLink className={QUIET_LINK} href={formsHref}>{universityFormWorkspace.title}</IntentPrefetchLink> : null}
      <IntentPrefetchLink className={QUIET_LINK} href={`/universities/manage?edit=${id}`}>Предложить обновление</IntentPrefetchLink>
    </div>
  );
}

export function UniversityUnavailable() { return <p role="alert" className="rounded-card border border-border bg-surface p-5 text-sm text-danger">Не удалось загрузить каталог. Обновите страницу. Это не означает, что опубликованных университетов нет.</p>; }
