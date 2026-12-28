import { SectionTabs } from "@/components/kit/SectionTabs";
import { COUNTRY_VIEWS, countryHref, type CountryView } from "@/lib/university-geo-groups";

const VIEW_LABELS: Readonly<Record<CountryView, string>> = { cities: "Города", list: "Списком", map: "Карта" };

/** Виды страны: города, список по городам, карта. */
export function CountryViewTabs({ code, current }: Readonly<{ code: string; current: CountryView }>) {
  return (
    <SectionTabs
      label="Вид страны"
      value={current}
      tabs={COUNTRY_VIEWS.map((view) => ({ key: view, label: VIEW_LABELS[view], href: countryHref(code, view) }))}
    />
  );
}
