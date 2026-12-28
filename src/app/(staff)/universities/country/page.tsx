import { notFound } from "next/navigation";

import { countryPhotoFile } from "@/components/staff/universities-next/country-photo-files";
import { CountryCards, type CountryCardModel } from "@/components/staff/universities-next/UniversityCountryCards";
import { BackLink } from "@/components/staff/universities-next/UniversityGeoViews";
import { UniversityShell } from "@/components/staff/universities-next/UniversityShell";
import { universityCountry, UniversityUnavailable } from "@/components/staff/universities/UniversityCatalogue";
import { requireV3PageActor } from "@/lib/platform-guards";
import { STUDY_COUNTRY_CODES } from "@/lib/study-countries";
import { compareByLocale, hasNoQuery } from "@/lib/university-geo-groups";
import { geographyPhotoSources } from "@/lib/university-photo-url";
import { readStaffCountryPhotos } from "@/lib/v3/catalog-geography-source";
import { readStaffCountryTotals } from "@/lib/v3/university-geo-source";
import { readStaffUniversityCountries } from "@/lib/v3/university-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Университеты" };

/**
 * Университеты по странам (CRM): вход в страну → города → вузы города и
 * карту страны, как в кабинете студента. Страны единого списка в порядке
 * продукта, затем прочие (их карточки студенты не видят) по названию.
 * Право и чтение те же, что у каталога (`catalog.read`). Фото страны — то же, что в портале (28.12.2026), а если в базе его нет — снимок из
 * проекта. Фото — украшение: не прочиталось — страны остаются на месте.
 */
export default async function UniversityCountriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [actor, query] = await Promise.all([requireV3PageActor("/universities"), searchParams]);
  if (!hasNoQuery(query)) notFound();
  const back = <BackLink href="/universities">Все университеты</BackLink>;
  let facet, totals, photos;
  try {
    [facet, totals, photos] = await Promise.all([readStaffUniversityCountries(actor), readStaffCountryTotals(actor), readStaffCountryPhotos(actor).catch(() => null)]);
  } catch {
    return <UniversityShell title="Университеты по странам" back={back}><UniversityUnavailable /></UniversityShell>;
  }
  const known = STUDY_COUNTRY_CODES.filter((code) => facet.countries.includes(code));
  const others = facet.countries.filter((code) => !STUDY_COUNTRY_CODES.includes(code)).sort((a, b) => compareByLocale(universityCountry(a), universityCountry(b)));
  const countries: CountryCardModel[] = [...known, ...others].map((code) => {
    const photo = photos?.get(code);
    return { code, name: universityCountry(code), count: totals?.get(code) ?? null, photo: (photo && geographyPhotoSources(photo.path, [320, 640, 960])) ?? countryPhotoFile(code) };
  });
  return (
    <UniversityShell title="Университеты по странам" back={back} meta="Страна, затем город и вузы города; карта кампусов страны">
      {countries.length > 0
        ? <CountryCards countries={countries} />
        : <p className="rounded-card border border-border bg-surface p-5 t-body-compact text-fg-2">Пока нет опубликованных карточек.</p>}
    </UniversityShell>
  );
}
