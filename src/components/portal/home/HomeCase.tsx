import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";

import type { Locale } from "@/lib/i18n-data";
import { homeDueStatus } from "@/lib/portal/home-dates";
import { formatPortalString, getPortalStrings, type PortalStrings } from "@/lib/portal/i18n";
import { homeCaseRows } from "@/lib/portal/portal-decoders";
import type { StudentPortalAction, StudentPortalOverview } from "@/lib/v3/portal-source";

import { PortalStatus } from "../admission/PortalStatus";
import { formatPortalMoney, studentActionDueLabel } from "../admission/presentation";
import { HomeCardHead, HomeEmpty, HomeHint, HomeIcon, type HomeIconName } from "./HomeParts";

type AdmissionStrings = PortalStrings<"admission">;

export function actionTitle(action: StudentPortalAction, strings: AdmissionStrings): string {
  const verb = action.kind === "payment"
    ? strings.actionPayment
    : action.kind === "task"
      ? strings.actionTask
      : action.kind === "upload_document"
        ? strings.actionUpload
        : strings.actionReplace;
  return `${verb}: ${action.label}`;
}

export function actionHref(action: StudentPortalAction): string {
  if (action.kind === "payment") return "/portal/payments";
  // У задачи нет своей страницы: ответить или спросить о ней можно в чате с командой.
  if (action.kind === "task") return "/portal/messages?view=chat";
  return `/portal/documents#document-${action.documentSlotId}`;
}

function actionIcon(action: StudentPortalAction): HomeIconName {
  return action.kind === "payment" ? "payments" : action.kind === "task" ? "todo" : "documents";
}

function actionOpenLabel(action: StudentPortalAction, strings: AdmissionStrings): string {
  return action.kind === "payment" ? strings.openPayment : action.kind === "task" ? strings.openTask : strings.openDocument;
}

/** У двух траншей могут совпасть подпись и срок: ключ оплаты — её место в списке. */
function actionKey(action: StudentPortalAction, index: number): string {
  return action.kind === "payment" ? `payment-${index}` : action.kind === "task" ? `task-${action.taskId}` : action.documentSlotId;
}

/** Срок дела словом в пилюле статуса портала; цвет и слова — общее правило `homeDueStatus` (веб и приложение). */
function DueStatus({ dueAt, today, now, locale }: Readonly<{ dueAt: string; today: string; now: Date; locale: Locale }>) {
  const status = homeDueStatus(dueAt, today, now, locale, getPortalStrings("home", locale));
  return <PortalStatus label={status.label} tone={status.tone} />;
}

/**
 * «Что сделать сейчас» на «Главной» клиента (assisted): ближайшее действие дела — та же модель E2, что у «Моего
 * поступления». 08.11.2026 (по образцу пользователя): шапка карточки и спокойное пустое состояние со значком.
 * 18.11.2026: красная кнопка только у первого дела, следующие два — строками; пояснение «откуда действия» — за «?» в
 * шапке, рядом с заголовком — число дел. У каждого дела значок по виду (документ или оплата; у первого — красноватая
 * плитка, как значки пустых состояний) и срок словом: «через 5 дней», «завтра», «просрочено на 3 дня». Образец
 * документа рядом с делом пробовали и сняли (пользователь, 18.11.2026). Сбой чтения — честная плашка без пояснения.
 */
export function HomeCase({ overview, failed, today, now, locale }: Readonly<{
  /** `null` — RPC вернул пустой обзор (дело без плана). */
  overview: StudentPortalOverview | null;
  failed: boolean;
  /** Сегодня по Бишкеку (YYYY-MM-DD): от него считается «через N дней». */
  today: string;
  /** Момент запроса: срок, прошедший сегодня по часам, — уже «просрочено». */
  now: Date;
  locale: Locale;
}>) {
  const strings = getPortalStrings("home", locale);
  const admission = getPortalStrings("admission", locale);
  const primary = overview?.studentAction ?? null;
  const { next, remaining } = homeCaseRows(overview?.studentActions ?? []);
  const primaryDue = primary ? studentActionDueLabel(primary) : null;

  return (
    <section aria-labelledby="home-case" className="pt-card pt-home-box pt-home-case">
      <HomeCardHead
        id="home-case"
        title={strings.caseHeading}
        count={failed ? null : overview?.studentActions.length ?? null}
        action={failed ? null : <HomeHint label={strings.caseHint} text={strings.caseFoot} />}
      />
      {failed ? (
        <p role="alert" className="pt-alert">{strings.caseUnavailable}</p>
      ) : primary ? (
        <div className="pt-home-case-body">
          <span className="pt-home-case-icon" aria-hidden="true">
            <HomeIcon name={actionIcon(primary)} />
          </span>
          <div className="pt-home-case-main">
            <h3 className="pt-home-case-title">{actionTitle(primary, admission)}</h3>
            {/* Срок и сумма — только когда они есть: «Срок: не указан» ничего не сообщает. */}
            {(primaryDue && primary.dueAt) || primary.kind === "payment" ? (
              <dl className="pt-home-case-facts">
                {primaryDue && primary.dueAt ? (
                  <div className="pt-home-case-fact">
                    <dt>{admission.dueTerm}</dt>
                    <dd>
                      <time dateTime={primary.dueAt}>{primaryDue}</time>
                      <DueStatus dueAt={primary.dueAt} today={today} now={now} locale={locale} />
                    </dd>
                  </div>
                ) : null}
                {primary.kind === "payment" ? (
                  <div className="pt-home-case-fact">
                    <dt>{admission.amountTerm}</dt>
                    <dd className="pt-data">{formatPortalMoney(primary.amountMinor, primary.currency)}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            <div className="pt-home-case-actions">
              <IntentPrefetchLink href={actionHref(primary)} className="pt-btn">
                {actionOpenLabel(primary, admission)}
              </IntentPrefetchLink>
            </div>
          </div>
        </div>
      ) : (
        <HomeEmpty icon="todo" title={overview ? admission.calmDone : admission.calmNoPlan} />
      )}
      {!failed && (next.length > 0 || remaining > 0) ? (
        <div className="pt-home-case-rest">
          {next.length > 0 ? (
            <ul className="pt-home-case-next">
              {next.map((action, index) => {
                const due = action.dueAt ? studentActionDueLabel(action) : null;
                return (
                  <li key={actionKey(action, index)}>
                    <IntentPrefetchLink href={actionHref(action)} className="pt-home-case-row">
                      <span className="pt-home-case-row-icon" aria-hidden="true">
                        <HomeIcon name={actionIcon(action)} />
                      </span>
                      <span className="pt-home-case-row-title">{actionTitle(action, admission)}</span>
                      {due && action.dueAt ? (
                        <span className="pt-home-case-row-due">
                          {/* Дата словами видна в пилюле; точный день — для читалки. */}
                          <span className="pt-sr-only">{admission.dueTerm} <time dateTime={action.dueAt}>{due}</time>, </span>
                          <DueStatus dueAt={action.dueAt} today={today} now={now} locale={locale} />
                        </span>
                      ) : null}
                    </IntentPrefetchLink>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {remaining > 0 ? (
            <IntentPrefetchLink href="/portal/documents" className="pt-link pt-home-case-more">
              {formatPortalString(strings.caseMore, { count: String(remaining) })}
            </IntentPrefetchLink>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
