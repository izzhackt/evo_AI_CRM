import Link from "next/link";
import type { CatalogPreparation } from "@/lib/portal/catalog-preparations";
import type { Locale } from "@/lib/i18n-data";
import type { PortalStrings } from "@/lib/portal/i18n";
import { universityDateLabel } from "@/lib/portal/universities";

/** «Набор» и срок подачи заявки — их заполняет куратор (решение владельца 04.12.2026); пустое не рисуется. */
export function ApplicationIntakeFacts({ item, strings, locale }: {
  item: Pick<CatalogPreparation, "intakeLabel" | "universityDeadlineOn">;
  strings: PortalStrings<"preparations">;
  locale: Locale;
}) {
  if (!item.intakeLabel && !item.universityDeadlineOn) return null;
  return <dl className="pt-facts">
    {item.intakeLabel ? <div className="pt-fact"><dt>{strings.applicationIntake}</dt><dd>{item.intakeLabel}</dd></div> : null}
    {item.universityDeadlineOn ? <div className="pt-fact"><dt>{strings.applicationDeadline}</dt>
      <dd className="pt-data"><time dateTime={item.universityDeadlineOn}>{universityDateLabel(item.universityDeadlineOn, locale)}</time></dd></div> : null}
  </dl>;
}

export function PreparationList({ items, strings, locale, canSelect = true }: {
  items: readonly CatalogPreparation[] | null;
  strings: PortalStrings<"preparations">;
  locale: Locale;
  /** false — выбор программ закрыт для дела: вместо «выберите программу» зовём в каталог. */
  canSelect?: boolean;
}) {
  return <section className="pt-prep-list-section" aria-labelledby="selected-programs-title">
    <div className="pt-prep-section-heading"><h2 id="selected-programs-title" className="pt-section-title">{strings.title}</h2>
      <Link className="pt-link" href="/portal/universities">{canSelect ? strings.catalog : strings.catalogBrowse}</Link>
    </div>
    <p className="pt-prep-note">{strings.lead}</p>
    {items === null ? <p className="pt-prep-error" role="status">{strings.listUnavailable}</p> : items.length === 0 ? <p className="pt-prep-empty">{canSelect ? strings.empty : strings.emptyBrowse}</p> :
      <ul className="pt-prep-list">{items.map((item) => {
        const program = item.content.programs.find((program) => program.id === item.programId);
        return <li key={item.applicationId} className="pt-prep-list-row">
          <div className="pt-prep-summary"><p className="pt-prep-university">{item.content.name}</p>
            <h3><Link href={`/portal/preparations/${item.applicationId}`}>{program?.title ?? item.content.name}</Link></h3>
            <p className="pt-prep-application-status">{strings[`status.${item.applicationStatus}`]}</p>
            <ApplicationIntakeFacts item={item} strings={strings} locale={locale} />
          </div>
          <Link className="pt-btn-ghost" href={`/portal/preparations/${item.applicationId}`} aria-label={`${strings.open}: ${program?.title ?? item.content.name}`}>{strings.open}</Link>
        </li>;
      })}</ul>}
  </section>;
}
