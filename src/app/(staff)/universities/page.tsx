import { notFound } from "next/navigation";
import { UniversitiesListNextLazy } from "@/components/staff/universities-next/UniversitiesNextLazy";
import { universityListProps, universityMenus } from "@/components/staff/universities-next/university-list-model";
import { universityCountry, UniversityUnavailable } from "@/components/staff/universities/UniversityCatalogue";
import { isStaffPreview, staffHasPermission } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { requireV3PageActor } from "@/lib/platform-guards";
import { UNIVERSITY_LEVELS } from "@/lib/platform-university-catalog";
import { listItemProgramCount, type UniversityListItem } from "@/lib/university-list-item";
import { universityCityRef } from "@/lib/university-geo-groups";
import { staffUniversityCountryOptions } from "@/lib/university-staff-countries";
import { readStaffCatalogGeographyBrowse } from "@/lib/v3/catalog-geography-source";
import { browseCatalogue, compareCountries, parseUniversityChoice, type UniversityChoice } from "@/lib/v3/university-browse";
import { readStaffUniversityCatalogue, readStaffUniversityCountries, readWholeStaffCatalogue } from "@/lib/v3/university-source";
import { catalogueServerPage, catalogueSortedPage, sortCatalogueRows } from "@/lib/v3/university-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Университеты" };

export default async function UniversitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [actor, params] = await Promise.all([requireV3PageActor("/universities"), searchParams]);
  const choice = parseUniversityChoice(params) ?? notFound();
  const canManage = !isStaffPreview(actor) && staffHasPermission(actor, "catalog.import.manage");
  let props;
  try {
    props = await readList(actor, choice, canManage);
  } catch {
    // Меню «…» остаётся: управление каталогом и карта читаются отдельно.
    const empty = universityListProps(catalogueSortedPage([], 0), choice, [], null, canManage);
    return <UniversitiesListNextLazy {...empty} failure={<UniversityUnavailable />} />;
  }
  return <UniversitiesListNextLazy {...props} />;
}

async function readList(actor: ActivePlatformActor, choice: UniversityChoice, canManage: boolean) {
  // Справочник городов не прочитался — вуз показывает город подписью своей карточки, список не падает.
  const [items, directory] = await Promise.all([readWholeStaffCatalogue(actor), readStaffCatalogGeographyBrowse(actor).catch(() => null)]);
  if (items) {
    const browse = browseCatalogue(items, choice, directory, universityCountry);
    return universityListProps(catalogueSortedPage(browse.rows, choice.offset), choice, universityMenus(choice, browse), items.length, canManage);
  }
  // Каталог длиннее предела полного чтения: ищет и отбирает сервер, поэтому только «Страна» и «Уровень» и без чисел в меню.
  const limited: UniversityChoice = { ...choice, city: "", language: "" };
  const [catalogue, facet] = await Promise.all([readStaffUniversityCatalogue(actor, limited), readStaffUniversityCountries(actor)]);
  const rows = catalogue.items.map((university: UniversityListItem) => ({ university, city: universityCityRef(university, directory), programs: listItemProgramCount(university, limited.level) }));
  const page = catalogue.kind === "complete" ? catalogueSortedPage(sortCatalogueRows(rows, limited.sort), limited.offset) : catalogueServerPage(rows, limited.offset, catalogue.nextOffset);
  const countries = staffUniversityCountryOptions(facet.countries, "").map(({ code }) => ({ key: code, label: universityCountry(code) })).sort(compareCountries);
  return universityListProps(page, limited, universityMenus(limited, { countries, levels: UNIVERSITY_LEVELS.map((key) => ({ key })) }), null, canManage);
}
