"use client";

import Link from "next/link";

import { EmptyState, StatTile, WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { PortalUsageRead } from "@/lib/portal-usage-contract";

const n = (value: number) => value.toLocaleString("ru-RU");
const TILES = "grid grid-cols-2 gap-3 md:grid-cols-4";

/**
 * «Порталы и приложение»: честные числа из функции базы `portal_usage_report_v1` (миграция 410). Каждая цифра подписана набором, по
 * которому считана; ни процентов, ни сравнений с прошлым периодом (сравнивать не с чем). Входы с сайта и из приложения не разделены:
 * база не различает, откуда вошёл студент. Нет ни одного дела — честное пустое состояние, а не нули.
 */
export function PortalUsageNext({ read }: Readonly<{ read: PortalUsageRead }>) {
  if (read.status === "denied") {
    return <div className="rounded-card border border-border bg-surface" data-testid="v3-portal-usage-denied"><EmptyState title="Нет доступа к отчёту о порталах: он открыт только администратору." /></div>;
  }
  if (read.status === "unavailable") {
    return (
      <div role="alert" className="rounded-card border border-border bg-card" data-testid="v3-portal-usage-unavailable">
        <EmptyState tone="danger" title="Не удалось загрузить отчёт о порталах. Проверьте подключение и повторите." action={<Button variant="outline" asChild><Link href="/finance?tab=portals">Обновить</Link></Button>} />
      </div>
    );
  }
  const { cases, registrations, termsAcceptedIn } = read.usage;
  if (cases.total === 0 && registrations.submitted30d === 0 && registrations.pending === 0) {
    return <div className="rounded-card border border-border bg-card" data-testid="v3-portal-usage"><EmptyState title="Пока нет ни одного дела и ни одной регистрации." /></div>;
  }
  const accepted = termsAcceptedIn.web + termsAcceptedIn.ios + termsAcceptedIn.android;
  const ofOpen = `из ${n(cases.open)} открытых порталов`;
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-portal-usage">
      <WidgetCard title="Порталы студентов" help="Считаются дела. Портал открыт — дело ведёт куратор и к нему привязан студент; не открыт — дело ещё ждёт передачи; закрыт — дело закрыто. Три числа вместе дают все дела.">
        <div className={TILES}>
          <StatTile label="Портал открыт" value={n(cases.open)} hint={`из ${n(cases.total)} дел`} />
          <StatTile label="Портал не открыт" value={n(cases.none)} hint="дел" />
          <StatTile label="Портал закрыт" value={n(cases.closed)} hint="дел" />
        </div>
      </WidgetCard>
      <WidgetCard title="Входы на открытые порталы" help="Считается дата последнего нового входа студента. Продление уже открытой сессии её не меняет. Откуда вошёл студент, с сайта или из приложения, база не хранит, поэтому разделения нет.">
        <div className={TILES}>
          <StatTile label="Не входил" value={n(cases.neverSignedIn)} hint={ofOpen} />
          <StatTile label="Входил за 7 дней" value={n(cases.signedIn7d)} hint={ofOpen} />
          <StatTile label="Входил за 30 дней" value={n(cases.signedIn30d)} hint={ofOpen} />
        </div>
      </WidgetCard>
      <WidgetCard title="Новые регистрации" help="Студент сам прислал регистрацию. Одобрение открывает ему портал.">
        <div className={TILES}>
          <StatTile label="Ждут решения" value={n(registrations.pending)} hint="регистраций сейчас" />
          <StatTile label="Прислано за 30 дней" value={n(registrations.submitted30d)} hint="регистраций" />
        </div>
      </WidgetCard>
      <WidgetCard title="Где студенты приняли условия" help="Это одно действие при первом входе, а не вход: по нему видно, где студент впервые открыл портал, но не где он бывает сейчас. Студенты, принявшие условия при регистрации, сюда не попадают.">
        <div className={TILES}>
          <StatTile label="На сайте" value={n(termsAcceptedIn.web)} hint={`из ${n(accepted)} студентов`} />
          <StatTile label="В приложении, iPhone" value={n(termsAcceptedIn.ios)} hint={`из ${n(accepted)} студентов`} />
          <StatTile label="В приложении, Android" value={n(termsAcceptedIn.android)} hint={`из ${n(accepted)} студентов`} />
        </div>
      </WidgetCard>
    </div>
  );
}
