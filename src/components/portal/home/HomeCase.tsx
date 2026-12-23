import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";

import type { Locale } from "@/lib/i18n-data";
import { homeDueDate, homeDueStatus } from "@/lib/portal/home-dates";
import { formatPortalString, getPortalStrings, type PortalStrings } from "@/lib/portal/i18n";
import { homeCaseRows } from "@/lib/portal/portal-decoders";
import type { StudentPortalAction, StudentPortalOverview } from "@/lib/v3/portal-source";

import { formatPortalMoney, studentActionDueLabel } from "../admission/presentation";
import { HomeCaseRows } from "./HomeCaseRows";
import { HomeCardHead, HomeEmpty, HomeHint, HomeIcon, type HomeIconName } from "./HomeParts";

type AdmissionStrings = PortalStrings<"admission">;

function actionVerb(action: StudentPortalAction, strings: AdmissionStrings): string {
  return action.kind === "payment"
    ? strings.actionPayment
    : action.kind === "task"
      ? strings.actionTask
      : action.kind === "upload_document"
        ? strings.actionUpload
        : strings.actionReplace;
}

export function actionTitle(action: StudentPortalAction, strings: AdmissionStrings): string {
  return `${actionVerb(action, strings)}: ${action.label}`;
}

/** Слово дела мелко над названием (23.12.2026, вариант A владельца; так же в приложении). Читалка слышит «Задача: название». */
function ActionName({ action, strings }: Readonly<{ action: StudentPortalAction; strings: AdmissionStrings }>) {
  return (
    <>
      <span className="pt-home-case-verb">{actionVerb(action, strings)}<span className="pt-sr-only">: </span></span>
      <span className="pt-home-case-name">{action.label}</span>
    </>
  );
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

/** Срок дела словом: цвет и слова — общее правило `homeDueStatus` (веб и приложение). */
function DueStatus({ dueAt, today, now, locale }: Readonly<{ dueAt: string; today: string; now: Date; locale: Locale }>) {
  const status = homeDueStatus(dueAt, today, now, locale, getPortalStrings("home", locale));
  return <span className="pt-home-case-due" data-tone={status.tone}>{status.label}</span>;
}

/** Следующее дело строкой: значок, слово дела над названием, срок и стрелка. */
function CaseRow({ action, today, now, locale }: Readonly<{ action: StudentPortalAction; today: string; now: Date; locale: Locale }>) {
  const admission = getPortalStrings("admission", locale);
  const due = action.dueAt ? studentActionDueLabel(action) : null;
  return (
    <li>
      <IntentPrefetchLink href={actionHref(action)} className="pt-home-case-row">
        <span className="pt-home-case-row-icon" aria-hidden="true">
          <HomeIcon name={actionIcon(action)} />
        </span>
        <span className="pt-home-case-row-title"><ActionName action={action} strings={admission} /></span>
        {due && action.dueAt ? (
          <span className="pt-home-case-row-due">
            {/* Видно «через N дней»; точный день — для читалки. */}
            <span className="pt-sr-only">{admission.dueTerm} <time dateTime={action.dueAt}>{due}</time>, </span>
            <DueStatus dueAt={action.dueAt} today={today} now={now} locale={locale} />
          </span>
        ) : null}
        <span className="pt-home-case-row-next" aria-hidden="true"><HomeIcon name="next" /></span>
      </IntentPrefetchLink>
    </li>
  );
}

/**
 * «Что сделать сейчас» на «Главной» клиента (assisted): ближайшее действие дела — та же модель E2, что у «Моего
 * поступления». 08.11.2026 (по образцу пользователя): шапка карточки и спокойное пустое состояние со значком.
 * 18.11.2026: красная кнопка только у первого дела; пояснение «откуда действия» — за «?» в
 * шапке, рядом с заголовком — число дел. У каждого дела значок по виду (документ, оплата, задача; у первого — красноватая
 * плитка, как значки пустых состояний) и срок словом: «через 5 дней», «завтра», «просрочено на 3 дня». 23.12.2026
 * (вариант A владельца): слово дела — подписью над названием, срок — текстом без рамки, у строк стрелка; у задачи кнопка
 * контурная, потому что сообщение команде её не выполняет. Сразу видны два дела, остальные раскрывает «Ещё N». Образец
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
  const { next, rest } = homeCaseRows(overview?.studentActions ?? []);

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
            <h3 className="pt-home-case-title"><ActionName action={primary} strings={admission} /></h3>
            {/* Срок и сумма — только когда они есть: «Срок: не указан» ничего не сообщает. */}
            {primary.dueAt || primary.kind === "payment" ? (
              <dl className="pt-home-case-facts">
                {primary.kind === "payment" ? (
                  <div className="pt-home-case-fact">
                    <dt className="pt-sr-only">{admission.amountTerm}</dt>
                    <dd className="pt-data pt-home-case-amount">{formatPortalMoney(primary.amountMinor, primary.currency)}</dd>
                  </div>
                ) : null}
                {primary.dueAt ? (
                  <div className="pt-home-case-fact">
                    <dt className="pt-sr-only">{admission.dueTerm}</dt>
                    <dd>
                      <HomeIcon name="calendar" />
                      <time dateTime={primary.dueAt}>
                        {formatPortalString(admission.howToPayAmountDue, { date: homeDueDate(primary.dueAt, today, locale) })}
                      </time>
                      <DueStatus dueAt={primary.dueAt} today={today} now={now} locale={locale} />
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            <div className="pt-home-case-actions">
              {primary.kind === "task" ? (
                <IntentPrefetchLink href={actionHref(primary)} className="pt-btn-ghost">
                  <HomeIcon name="message" />
                  {actionOpenLabel(primary, admission)}
                </IntentPrefetchLink>
              ) : (
                <IntentPrefetchLink href={actionHref(primary)} className="pt-btn">
                  {actionOpenLabel(primary, admission)}
                </IntentPrefetchLink>
              )}
            </div>
          </div>
        </div>
      ) : (
        <HomeEmpty icon="todo" title={overview ? admission.calmDone : admission.calmNoPlan} />
      )}
      {!failed && next.length > 0 ? (
        <div className="pt-home-case-rest">
          <HomeCaseRows
            first={next.map((action, index) => <CaseRow key={actionKey(action, index)} {...{ action, today, now, locale }} />)}
            rest={rest.map((action, index) => <CaseRow key={actionKey(action, index)} {...{ action, today, now, locale }} />)}
            more={formatPortalString(strings.caseMore, { count: String(rest.length) })}
            less={strings.caseLess}
          />
        </div>
      ) : null}
    </section>
  );
}
