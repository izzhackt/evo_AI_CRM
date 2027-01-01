import type { FixedRole } from "@/lib/fixed-role-policy";
import type { DocumentChecklistKey } from "@/lib/portal/document-catalog";
import type { ProfileFieldKey } from "@/lib/student-profile-fields";
import type { StudentApplication } from "@/lib/student-application-contract";
import type { StudentInfoSections } from "@/lib/student-info-contract";
import type {
  PlatformApplicationQueueRow,
  PlatformStudentCaseView,
} from "@/lib/platform-admissions";
import type {
  PlatformCaseFinanceControl,
} from "@/lib/platform-finance-control";
import type { PlatformSalesWorkflowLead } from "@/lib/platform-sales-contract";
import type { PlatformSalesLinkedConversation } from "@/lib/platform-sales";
import type { LeadHandoffStripRead } from "@/lib/sales-numbers-contract";
import type { HandoffAcknowledgement, SalesHandoffAcknowledgement } from "@/lib/platform-handoff-acknowledgement";
import type {
  PlatformLeadAdmissionsGateSnapshot,
  PlatformLeadAdmissionsHandoffSnapshot,
  PlatformStudentCaseHandoffContext,
} from "@/lib/platform-student-handoff";
import type { PlatformCaseVisa } from "@/lib/platform-case-operations-contract";
import type { AdmissionsDirection } from "@/lib/platform-admissions-playbook-contract";
import type { CaseDirectionChange } from "@/lib/platform-case-direction-change";
import type { CasePaymentDetail } from "@/lib/platform-case-payment-detail";
import type { CaseDocumentDetail, CaseEventAuthor } from "@/lib/platform-case-history-detail";
import type { CaseClosureDetail, CaseStageChange } from "@/lib/platform-case-event-detail";
import type {
  PlatformCaseContractWorkspace,
  PlatformContractRetryOperation,
} from "@/lib/platform-contract-workflow";
import type {
  PlatformCaseNoteSubject,
} from "@/lib/platform-case-notes";

import type { DocumentGroup } from "./document-types";
import type { PlatformStudentProfileFieldsSnapshot } from "@/lib/platform-student-profile-fields";
import type { PlatformCaseDocumentWorkspace } from "@/lib/platform-private-documents";
import type { LeadSaleConditions } from "@/lib/lead-sale-conditions-contract";
import type { LeadCabinetCase } from "@/lib/v3/lead-cabinet-source";

export type ProfileFieldSourceVersion = Readonly<{
  id: string; filename: string; versionNumber: number; downloadReady: boolean;
}>;

/** Current originals for explicit selection plus exactly referenced history. */
export function profileFieldSourceVersions(
  workspace: PlatformCaseDocumentWorkspace | null,
  fields: PlatformStudentProfileFieldsSnapshot | null,
  preview: boolean,
): readonly ProfileFieldSourceVersion[] {
  if (!workspace || !fields?.profile) return [];
  const referenced = new Set(fields.fields.flatMap(field => [
    field.sourceDocumentVersionId, ...field.proposals.map(proposal => proposal.sourceDocumentVersionId),
  ]).filter((id): id is string => id !== null));
  const versions = new Map<string, ProfileFieldSourceVersion>();
  const currentVersionIds = new Set(workspace.slots.map(slot => slot.currentVersionId));
  for (const slot of [...workspace.slots, ...workspace.removedSlots]) {
    for (const version of slot.versions) {
      const current = currentVersionIds.has(version.documentVersionId);
      if (!current && !referenced.has(version.documentVersionId)) continue;
      versions.set(version.documentVersionId, {
        id: version.documentVersionId, filename: version.originalFilename,
        versionNumber: version.versionNumber, downloadReady: version.downloadReady && !preview,
      });
    }
  }
  return [...versions.values()];
}

/**
 * Типы профиля.
 *
 * Разделены намеренно на две части:
 *
 * - `PersonProfile` — канонический lead/case snapshot from Supabase.
 * - `ProfileDraft` — additional canonical profile, checklist and finance
 *   projections composed by the V3 adapter. The historical type name is kept
 *   for component stability; it is not demo or fixture data.
 *
 * Граница проведена в типах, а не в комментарии, чтобы её нельзя было
 * случайно стереть: если поле переехало из образца в базу, это видно по
 * тому, что оно поменяло тип.
 *
 * Missing domain fields remain null or empty. The UI never fills them with a
 * sample person, file, payment or employee.
 */

export type ProfileRouteTarget =
  | Readonly<{ leadId: string; studentCaseId: null }>
  | Readonly<{ leadId: null; studentCaseId: string }>;

export type ProfileApplication = Readonly<{
  id: string;
  institution: string;
  program: string;
  intake: string;
  isPrimary: boolean;
  universityDeadlineOn: string | null;
  status: string;
  nextAction: string | null;
  nextActionAt: string | null;
}>;

export type ProfileVisaMilestone = Readonly<{
  id: string;
  kind: string;
  status: string;
  due: string | null;
  blockedReason: string | null;
}>;

export type ProfileEvent = Readonly<{
  id: string;
  transition: string;
  role: string;
  at: string | null;
  href?: string;
  changedFields?: readonly string[];
  /**
   * Журнал дела (132): что затронуто и когда — момент ISO как его отдал
   * сервер (у документов — null: 132 время загрузки не отдаёт). По ним лента
   * Student 360 (Э4) ставит событие среди заметок; «История» их не рисует.
   */
  targetKind?: "overview" | "documents" | "money" | "task" | "conversation";
  occurredAt?: string | null;
  /**
   * Объект события из того же ответа журнала (`target_id`): у событий заявки —
   * id заявки, по нему лента называет вуз и программу из уже прочитанных заявок.
   */
  targetId?: string;
  /**
   * Только у смены направления (`case.direction.set`): что было и что стало,
   * коды пяти направлений сотрудников. Нет поля - действие другое либо код
   * неизвестен; подпись со словами строит `journalEventText`.
   */
  directionChange?: CaseDirectionChange;
  /** Сумма и название у записанного платежа (376) и у удаления и возврата строки оплаты (505); подпись строит `journalEventText`. */
  paymentDetail?: CasePaymentDetail;
  /**
   * Кто сделал (388): сотрудник с именем, студент или автоматика; null — неизвестно. Нет поля — сервер автора не отдал
   * (событие документа у читателя без права на документы или ответ до 388). Слово строит `caseEventAuthorWord`.
   */
  author?: CaseEventAuthor | null;
  /** Событие документа (388), только у читателя с правом на документы: момент, название пункта, решение проверки. */
  documentDetail?: CaseDocumentDetail;
  /** Только у переноса по доске: коды этапов «из какого → в какой»; строку строит `caseEventDetailLine`. */
  stageChange?: CaseStageChange;
  /** Только у смены состояния дела: коды нового состояния и итога; закрытие читается «Дело закрыто: …». */
  closure?: CaseClosureDetail;
}>;

/** Настоящие данные. */
export type PersonProfile = Readonly<{
  leadId: string | null;
  person: string;
  email: string | null;
  phone: string | null;
  student: boolean;
  stage: string | null;
  caseStatus: string | null;
  source: string | null;
  qualification: string | null;
  arrived: string | null;
  nextAction: string | null;
  nextActionAt: string | null;
  handoff: Readonly<{ at: string; contract: boolean; payment: boolean; override: boolean }> | null;
  applications: readonly ProfileApplication[];
  visa: readonly ProfileVisaMilestone[];
  financeStop: string | null;
  timeline: readonly ProfileEvent[];
  timelineOlderHref?: string | null;
  timelineLatestHref?: string | null;
  /** Журнал дела не читается: читатель «Ждут куратора» без права на само дело (248/281). */
  timelineForbidden?: boolean;
}>;

export type ProfileActorRole = FixedRole;
export type ProfileSalesActorRole = Extract<FixedRole, "admin" | "sales">;

/** Canonical read model used by the profile's Sales-to-Admissions controls. */
export type ProfileSalesHandoffSnapshot = PlatformLeadAdmissionsHandoffSnapshot & Readonly<{
  canOpenCase: boolean;
}>;

/** Navigation follows the resolved case read, not permission to submit again. */
export function profileSalesHandoffSnapshot(
  handoff: PlatformLeadAdmissionsHandoffSnapshot,
  caseView: PlatformStudentCaseView | null,
  preview: boolean,
): ProfileSalesHandoffSnapshot {
  return Object.freeze({ ...handoff, canOpenCase: !preview && handoff.caseId !== null
    && caseView?.access === "full"
    && caseView.studentCase.studentCaseId === handoff.caseId
    && caseView.studentCase.organizationId === handoff.organizationId });
}

export type ProfileSalesSnapshot = Readonly<{
  lead: PlatformSalesWorkflowLead;
  /** Когда лид появился (`staff_sales_lead_detail`): первое событие ленты Lead 360 (Э4). */
  leadCreatedAt?: string | null;
  gate: PlatformLeadAdmissionsGateSnapshot;
  handoff: ProfileSalesHandoffSnapshot;
  /**
   * Полоса «Передача» (Э2, миграция 247): этап по правилу доски и
   * доказательства передачи с датами. `unavailable` — чтение не удалось:
   * ни этапа, ни галочек наугад.
   */
  strip: LeadHandoffStripRead;
  /**
   * Card ↔ chat link (plan §4/§12): `staff_sales_lead_detail` already reads
   * this (platform-sales.ts's `getPlatformSalesLead`); it was fetched but
   * never surfaced in the UI before this slice.
   */
  linkedConversations: readonly PlatformSalesLinkedConversation[];
}>;

export type ProfileNotesSnapshot = Readonly<{
  subject: PlatformCaseNoteSubject;
  rows: readonly Readonly<{
    body: string;
    authorDisplayName: string;
    createdAt: string;
  }>[];
}>;

export type ProfileAdmissionsRequestIds = Readonly<{
  createApplication: string;
  applications: Readonly<Record<string, string>>;
  applicationDetails: Readonly<Record<string, string>>;
  /** «Набор и срок подачи» save per application, own id/form/RPC. */
  applicationIntake: Readonly<Record<string, string>>;
  createStops: Readonly<Record<string, string>>;
  resolveStops: Readonly<Record<string, string>>;
  /** «Партнёр и решение» save per application (unified workflow S7). */
  partnerDetails: Readonly<Record<string, string>>;
  /** OTH-4: «Отметить статус» save per application, own id/form/RPC. */
  changeStatus: Readonly<Record<string, string>>;
}>;

/**
 * Партнёр и решение — editable since unified workflow S7 (plan §8, §11). See
 * `readApplicationPartnerDetails` in `src/lib/v3/admissions-source.ts` for
 * the key rename (a NEW, independent vocabulary — not the retired playbook
 * editor's camelCase keys) and the migration-184 write RPC.
 */
export type ApplicationPartnerDetails = Readonly<{
  applicationId: string;
  version: string;
  partnerContact: string | null;
  externalLink: string | null;
  decisionReference: string | null;
  decisionNote: string | null;
}>;

export type ProfileAdmissionsWorkspace = Readonly<{
  studentCaseId: string;
  caseState: "pending" | "active" | "closed";
  /** Unified workflow S4: the case DTO's own direction, replacing CaseHeader's deleted route-workspace read. */
  direction: AdmissionsDirection | null;
  /** Ключ списка документов дела (`documentChecklistKey`: CN, MY или страна Европы IT/CZ/PL); null — списка нет. */
  documentListKey?: DocumentChecklistKey | null;
  /** Страна дела кодом из списка стран продукта (целевая страна, иначе направление); null — не одна из них. */
  countryCode?: string | null;
  applications: readonly PlatformApplicationQueueRow[];
  /** «Набор» of each application by id; null when the read is unavailable. */
  applicationIntakes: Readonly<Record<string, string | null>> | null;
  /**
   * Kept in the model, intentionally not rendered (unified workflow S4): the
   * visa-case CRUD Card is retired (plan §11 — no separate visa case,
   * mandatory statuses or CRM-side workflow), but `getPlatformCaseVisa`
   * stays a real, load-bearing read elsewhere (portal history, the staff
   * visa queue in `platform-admissions-workspace.ts`). Same treatment as
   * `PersonProfile.visa` — see tabs.tsx's comment above «Как он к нам
   * пришёл».
   */
  visa: PlatformCaseVisa | null;
  finance: PlatformCaseFinanceControl | null;
  requestIds: ProfileAdmissionsRequestIds;
}>;

/** Canonical BW6 artifacts; Sales provenance exists only for handed-off cases. */
export type ProfileContractSnapshot = Readonly<{
  workspace: PlatformCaseContractWorkspace;
  handoff: PlatformStudentCaseHandoffContext | null;
}>;

/** Bounded retry identity preserved across a fail-closed action redirect. */
export type ProfileContractRetry = Readonly<{
  requestId: string;
  operation: PlatformContractRetryOperation;
  subjectId?: string;
}>;

/** One server-generated id per independently retryable command form. */
export type ProfileSalesRequestIds = Readonly<{
  contract: string;
  firstPayment: string;
  override: string;
  handoff: string;
  /** «Кабинет студента» on the lead card: approve/reject of the student's registration (unified workflow S1). */
  platformAccess: string;
  /** «Условия продажи» save on the lead card Overview (unified workflow S2). */
  saleConditions: string;
  /**
   * «Пожелания» / «Образование» / «Условия» (unified workflow S7): own
   * request ids, distinct from `saleConditions` above — all four blocks
   * write the same row, so sharing one id risks a same-user, same-instant
   * double-submit reusing an already-consumed request id before the
   * post-save `router.refresh()` remounts every block with fresh state.
   */
  wishesCard: string;
  educationCard: string;
  conditionsCard: string;
}>;

export type Payment = Readonly<{
  /** id обязательства: названия у разных платежей бывают одинаковыми («Первый платёж» дважды). */
  id: string;
  name: string;
  amount: string;
  /** Оплаченная часть частично оплаченного платежа («500 USD»); null — не оплачен или оплачен полностью. */
  paidPart: string | null;
  /** Оплачен, ждёт срока, просрочен. */
  state: "paid" | "due" | "overdue";
  /** Момент последней оплаты (оплачен) или срок (иначе); null — не указан. Дату рисует вкладка («ДД.ММ» по Бишкеку). */
  at: string | null;
}>;

export type Fact = Readonly<{
  label: string;
  value: string | null;
  /** Поле анкеты о том же самом: «Анкета» не повторяет одинаковое значение. Машинный код, а не подпись. */
  field?: ProfileFieldKey;
}>;

/** Дополнительные реальные проекции профиля; отсутствующие данные пусты. */
export type ProfileDraft = Readonly<{
  access: Readonly<{ documents: boolean; finance: boolean; studentProfile: boolean; contract: boolean }>;
  routeTarget: ProfileRouteTarget;
  /** Отображаемое имя ответственного сотрудника, если проекция его возвращает. */
  responsible: string | null;
  provider: string | null;
  person: readonly Fact[];
  study: readonly Fact[];
  /** «Изменить» в «Других сведениях дела» (458); null - нет права, просмотр роли или это лид. */
  infoEdit: StudentInfoSections | null;
  /** null means this section was not authorized/loaded, not an absent profile. */
  profileFields: PlatformStudentProfileFieldsSnapshot | null;
  studentApplication: StudentApplication | null;
  profileFieldSources: readonly ProfileFieldSourceVersion[];
  /** Канонический чеклист документов этого дела. */
  documents: readonly DocumentGroup[];
  /**
   * Есть в модели, намеренно не рисуется.
   *
   * Отдельной вкладки «Файлы» нет: файл живёт при своём пункте в документах,
   * и второй список перечислял бы те же файлы во втором месте. К тому же имя
   * файла, к которому не привязан сам файл, — нарисованная галочка.
   */
  otherFiles: readonly Readonly<{ name: string; size: string; at: string }>[];
  budget: string | null;
  currency: string | null;
  payments: readonly Payment[];
  paid: string | null;
  remaining: string | null;
  /** Доля оплаченного, 0–100, для шапки и «Хода дела»: от стоимости договора, без неё — по графику. null — считать не из чего. */
  paidPercent: number | null;
  /** Откуда `paidPercent`; «schedule» подписывается словом «по графику», «mixed» — разные валюты, процента нет. */
  paidBasis: "contract" | "schedule" | "mixed" | null;
  /** Остаток и переплата в том же основании, что процент (`remaining` — всегда по графику, для «Всего · оплачено · остаток»). */
  paidRemaining: string | null;
  overpaid: string | null;
  admissions: ProfileAdmissionsWorkspace | null;
  /** Full BW6 contract/report workspace; absent for leads and Sales views. */
  contract: ProfileContractSnapshot | null;
  handoffAcknowledgement: (HandoffAcknowledgement & Readonly<{ requestId: string }>) | null;
  salesHandoffAcknowledgement: SalesHandoffAcknowledgement | null;
  /**
   * «Условия продажи» (unified workflow S2): populated on the lead Overview
   * branch (readLeadProfile) — the block where заполнение условий happens before
   * any report save; the group is then editable. The case card no longer
   * shows a «Данные продажи» group (owner, 03.12.2026): the conditions are
   * edited on the lead card; the case-only branch (readCaseProfile) holds
   * null. null elsewhere.
   */
  saleConditions: LeadSaleConditions | null;
  /**
   * Дело лида, в котором живёт кабинет студента (unified workflow S7): populated
   * only on the lead-only Overview branch, same scoping as `saleConditions`
   * above. null on a full case (a case already exists by definition there).
   */
  leadCabinetCase: LeadCabinetCase | null;
  /**
   * Есть в модели, намеренно не рисуется.
   *
   * Дату договора во вкладке «Деньги» показывает карточка «Договор», и берёт
   * она её из `profile.handoff` — то есть из настоящих данных. Придуманная
   * дата рядом с настоящей была бы вторым источником правды об одном и том же
   * событии.
   */
  contractSignedAt: string | null;
  /**
   * Кто и когда передал дело в сопровождение — из уже читаемого контекста
   * передачи (`staff_student_case_handoff_context`); null — дело не из
   * продаж или это не дело. «Передал» в «Сведениях» Student 360 (Э4).
   */
  handedOffBy?: Readonly<{ name: string; at: string }> | null;
  /**
   * Дело открыл читатель «Ждут куратора» (248, 281): он назначает куратора, но
   * права на само дело у него нет. Задачи, заметки, обращения и журнал дела
   * ему не читаются и не пишутся: страница говорит «нет доступа», а действий,
   * которые база отклонит, не предлагает.
   */
  assignOnly?: boolean;
}>;

export const TABS = [
  { key: "overview", title: "Обзор" },
  { key: "documents", title: "Документы" },
  // The URL contract (?tab=route) is pinned by tests/v3-operational-parity.test.mjs
  // and CuratorDay's link — only the visible title changes (plan §8/§13; «Вузы», 06.11.2026).
  { key: "route", title: "Вузы" },
  // У дела студента «Анкета» - раздел «Обзора» (06.11.2026), вкладки в ряду нет; адрес `?tab=anketa` открывает «Обзор» у «Анкеты».
  { key: "anketa", title: "Анкета" },
  // Адрес `?tab=money` не меняется; название - «Деньги» (06.11.2026).
  { key: "money", title: "Деньги" },
  { key: "history", title: "История" },
] as const;

export type TabKey = (typeof TABS)[number]["key"];

export function buildV3ProfileHref(
  target: ProfileRouteTarget,
  tab: string,
): string {
  const query = new URLSearchParams();
  if (target.leadId) query.set("id", target.leadId);
  if (target.studentCaseId) query.set("case", target.studentCaseId);
  query.set("tab", tab);
  return `/profile?${query.toString()}`;
}

/**
 * Доступ к вкладкам профиля. `gateForms` — у сотрудника есть формы
 * подтверждения вручную лида (Э8.4): они стоят наверху вкладки «Договор и
 * оплата», поэтому вкладка есть и у переданного лида. Финансов дела это не
 * открывает: `finance` не меняется.
 */
export type ProfileTabAccess = ProfileDraft["access"] & Readonly<{ gateForms?: boolean }>;

/**
 * Одна сборка доступа вкладок для адреса (`resolveTab` на странице), полосы
 * вкладок (`Profile`) и «Изменить» в «Передаче» (`leadWorkParts`):
 * `financeConfirm` — подтверждающий финансовые события видит вкладку дела,
 * связанного с лидом.
 */
export function profileTabAccess(
  access: ProfileDraft["access"],
  extra: Readonly<{ financeConfirm: boolean; gateForms: boolean }>,
): ProfileTabAccess {
  return { ...access, finance: access.finance || extra.financeConfirm, gateForms: extra.gateForms };
}

/**
 * Вкладки этого человека.
 *
 * Документы и договор заводятся на дело студента. Пока человек лид, дела нет —
 * и этих вкладок нет тоже: ни пустых, ни с объяснением, почему они пустые.
 * То же для остальных вкладок лида: «История» — журнал дела, его нет у лида без
 * дела и у того, кто само дело не читает (`hasAdmissions`; продажи у переданного
 * лида — события лида в «Ленте» на «Обзоре»), а пустая вкладка сказала бы, что
 * событий не было; «Анкета» лида есть, только если в ней что-то лежит
 * (`leadAnketa`, `leadAnketaHasContent`); «Договор и оплата» — только с формами
 * подтверждения вручную.
 */
export function tabsFor(
  student: boolean,
  access: ProfileTabAccess,
  hasAdmissions: boolean,
  leadAnketa = true,
): readonly (typeof TABS)[number][] {
  return TABS.filter((tab) => {
    if (tab.key === "documents") return student && access.documents;
    if (tab.key === "anketa") return student ? access.studentProfile : leadAnketa;
    if (tab.key === "money") return student ? access.finance || access.contract || access.gateForms === true : access.gateForms === true;
    if (tab.key === "route") return student && hasAdmissions;
    if (tab.key === "history") return student && hasAdmissions;
    return true;
  });
}

/**
 * Есть ли у лида без дела что показать во вкладке «Анкета»: ответы анкеты
 * платформы, итог квалификации или сведения анкеты. Интересующее направление
 * лида стоит в «Сведениях» Lead 360, телефон и почта — в «Контактах».
 */
export function leadAnketaHasContent(
  profile: Pick<PersonProfile, "qualification">,
  draft: Pick<ProfileDraft, "studentApplication" | "person" | "study">,
): boolean {
  return Boolean(profile.qualification) || draft.studentApplication !== null
    || draft.person.some((fact) => fact.value !== null) || draft.study.some((fact) => fact.value !== null);
}

/**
 * Вкладка из адреса. Чужая или недоступная этому человеку — открывается обзор:
 * `?tab=documents` у лида не должен ронять страницу.
 */
export function resolveTab(
  value: unknown,
  student: boolean,
  access: ProfileTabAccess,
  hasAdmissions: boolean,
  leadAnketa = true,
): TabKey {
  // Existing contract links keep their outcome/retry parameters in place.
  // The alias grants navigation only to the independently authorized section.
  if (value === "contract") return student && access.contract ? "money" : "overview";
  const found = tabsFor(student, access, hasAdmissions, leadAnketa).find((tab) => tab.key === value);
  return found ? found.key : "overview";
}
