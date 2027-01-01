import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Icon } from "@/components/icons";
import { UniversityShell } from "@/components/staff/universities-next/UniversityShell";
import { FxRates } from "@/components/staff/universities/geography/FxRates";
import { requireV3PageActor } from "@/lib/platform-guards";
import { canManageCatalogGeography, readStaffCatalogGeography } from "@/lib/v3/catalog-geography-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Университеты" };

/** Курсы валют для ориентира в USD (план 7.5): последний курс каждой валюты и форма «Внести курс». */
export default async function UniversityRatesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [actor, params] = await Promise.all([requireV3PageActor("/universities"), searchParams]);
  if (!canManageCatalogGeography(actor)) redirect("/access-denied?from=%2Funiversities");
  if (Object.keys(params).length) notFound();
  const back = <Link href="/universities" className="inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4"><Icon name="arrow-left" size={16} />Все университеты</Link>;
  let geography;
  try { geography = await readStaffCatalogGeography(actor); } catch {
    return <UniversityShell title="Курсы валют" back={back}><p role="alert" className="rounded-card border border-border bg-surface p-5 t-body-compact text-danger">Не удалось загрузить курсы. Обновите страницу: это не значит, что курсов нет.</p></UniversityShell>;
  }
  return (
    <UniversityShell title="Курсы валют" back={back}>
      {/* День по UTC: с ним сравнивают действие сохранения и current_date базы. */}
      <FxRates geography={geography} today={new Date().toISOString().slice(0, 10)} />
    </UniversityShell>
  );
}
