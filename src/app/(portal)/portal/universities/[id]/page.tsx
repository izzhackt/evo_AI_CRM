import { notFound } from "next/navigation";

import { UnavailableNotice } from "@/components/portal/universities/Places";
import { UniversityDetailView } from "@/components/portal/universities/Detail";
import { getLocale } from "@/lib/i18n";
import { universityUuid } from "@/lib/platform-university-catalog";
import { getPortalStrings } from "@/lib/portal/i18n";
import { WRITE_EVO_HREF } from "@/lib/portal/write-evo";
import {
  cityHref,
  countryHref,
  localizedText,
  universityHref,
  UNIVERSITIES_ALL_HREF,
  type StudentUniversityDetail,
} from "@/lib/portal/university-index";
import { UniversityNotFoundError, readStudentUniversityDetail } from "@/lib/portal/university-index-source";
import { readStudentCatalogPreparationsFor } from "@/lib/portal/catalog-preparations-source";
import { requireStudentPortalActor } from "@/lib/student-portal-guards";

export const dynamic = "force-dynamic";

/**
 * Страница вуза (PORT-3a, S3): RPC `student_university_detail_v1` (карточка,
 * страна и город для пути по каталогу, избранное, открытая консультация,
 * опубликованная стоимость) и параллельно список выбранных программ
 * `student_catalog_preparations_v2` (выбор «вуз + программа», 392; поле
 * `preparations` карточки знает только прежний выбор набора).
 * Вуз чужой, неизвестный или вне шести стран: 404, как раньше.
 */
export default async function UniversityPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [actor, route, locale] = await Promise.all([
    requireStudentPortalActor(),
    params,
    getLocale(),
  ]);
  const id = universityUuid(route.id) ?? notFound();
  const strings = getPortalStrings("universities", locale);
  // Сбой списка не прячет карточку: кнопка честно говорит, что список недоступен.
  const chosen = readStudentCatalogPreparationsFor(actor).catch(() => null);
  let detail: StudentUniversityDetail;
  try {
    detail = await readStudentUniversityDetail(id);
  } catch (error) {
    if (error instanceof UniversityNotFoundError) notFound();
    return (
      <main className="pt-page">
        <UnavailableNotice strings={strings} href={universityHref(id)} />
      </main>
    );
  }
  const { university, country, city } = detail;
  const crumbs = [
    { label: strings.title, href: UNIVERSITIES_ALL_HREF },
    { label: localizedText(country.name, locale), href: countryHref(country.code) },
    ...(city ? [{ label: localizedText(city.name, locale), href: cityHref(country.code, city.key) }] : []),
  ];
  const preparations = await chosen;
  return (
    <main className="pt-page">
      <UniversityDetailView
        university={university}
        crumbs={crumbs}
        costs={detail.costs}
        strings={strings}
        locale={locale}
        favored={detail.favored}
        selection={{
          scope: { organizationId: actor.organizationId, membershipId: actor.membershipId, studentCaseId: actor.studentCaseId },
          canSelect: actor.caseState === "active" && Boolean(actor.portalActivatedAt),
          bindings: preparations?.filter((item) => item.institutionId === university.id)
            .map(({ applicationId, institutionId, programId }) => ({ applicationId, institutionId, programId })) ?? null,
          strings: getPortalStrings("preparations", locale),
        }}
        // #1356: у клиента с сопровождением один вход к команде — чат; запрос консультации остаётся
        // студенту без сопровождения (у него чата нет) и в «Профиле».
        consultation={actor.accessTier === "assisted" ? null : {
          initialOpenRequest: detail.openConsultation,
          strings: getPortalStrings("consultation", locale),
        }}
        writeEvo={actor.accessTier === "assisted"
          ? { href: WRITE_EVO_HREF, label: getPortalStrings("home", locale).writeAction }
          : null}
      />
    </main>
  );
}
