import Link from "next/link";
import { notFound } from "next/navigation";
import { ApplicationRequirementsUI } from "@/components/portal/admissionPreparations/ApplicationRequirementsUI";
import { ApplicationIntakeFacts } from "@/components/portal/admissionPreparations/PreparationList";
import { getLocale } from "@/lib/i18n";
import { universityUuid } from "@/lib/platform-university-catalog";
import { getPortalStrings } from "@/lib/portal/i18n";
import { readStudentCatalogPreparations } from "@/lib/portal/catalog-preparations-source";
import { readStudentApplicationPackageReadiness } from "@/lib/portal/application-packages-source";
import { requireStudentPortalActor } from "@/lib/student-portal-guards";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const strings = getPortalStrings("preparations", await getLocale());
  return { title: `${strings.requirements} — EVO Admissions` };
}

export default async function StudentPreparationPage({ params }: { params: Promise<{ applicationId: string }> }) {
  const [actor, route, locale] = await Promise.all([requireStudentPortalActor(), params, getLocale()]);
  const applicationId = universityUuid(route.applicationId)?.toLowerCase() ?? notFound();
  const strings = getPortalStrings("preparations", locale);
  const documentStrings = getPortalStrings("programDocuments", locale);
  // A foreign/absent application is not exposed by another reader or Finance.
  const preparations = await readStudentCatalogPreparations(actor.studentCaseId).catch(() => null);
  if (preparations === null) return <main className="pt-page"><Link className="pt-link" href="/portal?view=programs#list">{strings.back}</Link>
    <h1 className="pt-page-title">{strings.requirements}</h1><p className="pt-prep-error" role="status">{strings.listUnavailable}</p>
    <Link className="pt-btn-ghost" href={`/portal/preparations/${applicationId}`}>{strings.refresh}</Link>
  </main>;
  const saved = preparations.find((item) => item.applicationId === applicationId) ?? notFound();
  const program = saved.content.programs.find((item) => item.id === saved.programId);
  const documents = await readStudentApplicationPackageReadiness(actor.studentCaseId, applicationId).catch(() => null);
  return <main className="pt-page pt-prep-detail">
    <Link className="pt-link" href="/portal?view=programs#list">{strings.back}</Link>
    <header className="pt-page-header">
      <p className="pt-prep-university">{saved.content.name}</p>
      <h1 className="pt-page-title">{program?.title ?? saved.content.name}</h1>
      <p className="pt-prep-application-status">{strings[`status.${saved.applicationStatus}`]}</p>
      <ApplicationIntakeFacts item={saved} strings={strings} locale={locale} />
      <p className="pt-prep-note">{strings.saved}</p>
      <p className="pt-prep-note">{strings.savedFacts}</p>
    </header>
    <ApplicationRequirementsUI key={`${actor.organizationId}:${actor.membershipId}:${actor.studentCaseId}:${applicationId}`} scope={{ organizationId: actor.organizationId, membershipId: actor.membershipId, studentCaseId: actor.studentCaseId }}
      applicationId={applicationId} initial={documents}
      canInitialize={actor.caseState === "active" && Boolean(actor.portalActivatedAt) && saved.applicationStatus === "preparation"}
      strings={strings} documentStrings={documentStrings} locale={locale}/>
  </main>;
}
