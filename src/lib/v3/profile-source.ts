import { staffPresentationCan, staffHasPermission, isStaffPreview } from "../platform-access.ts";
import "server-only";

import { randomUUID } from "node:crypto";
import { createSupabaseServerClient } from "../supabase/server";
import { caseSectionAccessForState, parseCaseSectionAccess, readCaseProfileSections, type CaseSectionAccess } from "./case-access-contract";
import { loadProfileSalesContext } from "./profile-route-load";
import { loadStudentApplicationForCase, loadStudentApplicationForLead } from "./student-application-source";
import { readLeadSaleConditions } from "./lead-sale-conditions-source";
import { readSalesEvoRates } from "./sales-evo-rate-source";
import { readLeadCabinetCase } from "./lead-cabinet-source";
import { readLeadHandoffStrip } from "./sales-numbers-source";
import { readCaseAgreement } from "./case-agreement-source";
import { withWhatsAppTitles } from "./whatsapp-contact-source";
import { orderDocumentGroupsByStage } from "@/lib/document-slot-choice";
import { caseDocumentChecklistKey } from "@/lib/portal/document-catalog";
import { isStudyCountryCode, studyCountryFromText } from "@/lib/study-countries";
import type { StudentApplication } from "@/lib/student-application-contract";
import { COMMUNICATION_LANGUAGES, countryWord, studentInfoSections } from "@/lib/v3/student-info-fields";
import { allDayDate, applicationStatus, caseCountry, caseDegree, caseIntake, caseProgram, visaStatus } from "@/lib/v3/wording";
import { ADMISSIONS_DIRECTIONS, ADMISSIONS_ATTENTION, type AdmissionsDirection, type AdmissionsAttention } from "@/lib/platform-admissions-playbook-contract";
import { readProfileActivity, type ProfileActivityCursor } from "@/lib/v3/profile-activity-source";
import type { ProfileActivityPage } from "@/lib/v3/profile-activity-parse";
import { getHandoffAcknowledgement, getSalesHandoffAcknowledgement, type HandoffAcknowledgement } from "@/lib/platform-handoff-acknowledgement";

import type { CaseAgreement } from "@/lib/platform-case-agreement-contract";
import { moneyAmount } from "@/components/staff/profile/case-money-view";
import { contractPaymentHeadline } from "@/components/staff/profile/case-payment-headline";
import type {
  DocumentCaseLinkTarget,
  DocumentGroup,
} from "@/components/staff/profile/document-types";
import type {
  PersonProfile,
  ProfileAdmissionsWorkspace,
  ProfileContractSnapshot,
  ProfileDraft,
  ProfileRouteTarget,
  ProfileSalesSnapshot,
} from "@/components/staff/profile/types";
import {
  profileFieldSourceVersions,
  profileSalesHandoffSnapshot,
} from "@/components/staff/profile/types";
import {
  getPlatformStudentCaseView,
  listPlatformApplicationsForStudentCase,
  listPlatformStudentCaseLeadLinks,
  listPlatformStudentCases,
  parsePlatformAdmissionsCursor,
  parsePlatformAdmissionsUuid,
  type PlatformAdmissionsCursor,
  type PlatformApplicationQueueRow,
  type PlatformStudentCasePageItem,
  type PlatformStudentCaseSnapshot,
  type PlatformStudentCaseState,
  type PlatformStudentCaseView,
} from "@/lib/platform-admissions";
import { parseStaffApplicationIntakes } from "@/lib/platform-application-contract";
import { getPlatformCaseVisa } from "@/lib/platform-case-operations";
import {
  readCaseNotes,
  type PlatformCaseNoteCursor,
  type PlatformCaseNotePage,
  type PlatformCaseNoteSubject,
} from "@/lib/platform-case-notes";
import type { PlatformCaseVisa } from "@/lib/platform-case-operations-contract";
import {
  getPlatformCaseFinanceControl,
  type PlatformCaseFinanceControl,
} from "@/lib/platform-finance-control";
import {
  getPlatformCaseContractWorkspace,
  type PlatformCaseContractWorkspace,
} from "@/lib/platform-contract-workflow";
import {
  getPlatformCaseDocumentWorkspace,
  type PlatformCaseDocumentWorkspace,
  type PlatformDocumentSlot,
} from "@/lib/platform-private-documents";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { getPlatformSalesLead } from "@/lib/platform-sales";
import {
  getPlatformLeadAdmissionsGate,
  getPlatformLeadAdmissionsHandoff,
  getPlatformStudentCaseHandoffContext,
  type PlatformStudentCaseHandoffContext,
} from "@/lib/platform-student-handoff";
import {
  getPlatformStudentProfile,
  type PlatformStudentProfileSnapshot,
} from "@/lib/platform-student-profile";
import {
  getPlatformStudentProfileFields,
  type PlatformStudentProfileFieldsSnapshot,
} from "@/lib/platform-student-profile-fields";

const DAY = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "Asia/Bishkek",
});
const FULL_DAY = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Bishkek",
});

type V3ProfileCoreView = Readonly<{
  profile: PersonProfile;
  details: ProfileDraft;
  sales: ProfileSalesSnapshot | null;
}>;

type V3ProfileNotesView = Readonly<{
  subject: PlatformCaseNoteSubject;
  page: PlatformCaseNotePage;
}>;

export type V3ProfileView = Readonly<
  V3ProfileCoreView & {
    notes: V3ProfileNotesView;
    /**
     * Страница журнала дела, прочитанная для вкладки «История» (курсор — с какой страницы), сырой ответ с курсором
     * продолжения: по нему «История» дела сводит журнал с заметками в одну хронологию. Нет поля — журнал не читали.
     */
    activity?: Readonly<{ page: ProfileActivityPage; cursor: ProfileActivityCursor | null }>;
  }
>;

export type V3ProfileCaseDirectoryParams = Readonly<{
  active: boolean;
  cursor: PlatformAdmissionsCursor | null;
  invalid: boolean;
  query?: string;
  state?: PlatformStudentCaseState;
  direction?: AdmissionsDirection | "unknown";
  curatorMembershipId?: string;
  attention?: AdmissionsAttention;
}>;

export type V3ProfileCaseDirectoryRow = Readonly<{
  access: "full" | "sales_summary";
  admissionsDisplayName: string | null;
  leadId: string | null;
  operationalStage: string | null;
  overdueObligationCount: number | null;
  overdueTaskCount: number | null;
  rejectedDocumentCount: number | null;
  responsibleSalesDisplayName: string | null;
  state: PlatformStudentCaseState;
  studentCaseId: string;
  studentDisplayName: string;
  targetCountry: string | null;
  targetDegree: string | null;
  updatedAt: string | null;
  admissionsDirection?: AdmissionsDirection | null;
  nextAction?: string | null;
  nextActionDueOn?: string | null;
  /** S3 (plan §7): «Ожидает принятия»/«Нужно назначить куратора» row badges. [] for sales_summary rows. */
  attentionFlags: readonly AdmissionsAttention[];
}>;

export type V3ProfileCaseDirectory = Readonly<{
  hasNext: boolean;
  nextCursor: PlatformAdmissionsCursor | null;
  rows: readonly V3ProfileCaseDirectoryRow[];
}>;

type FullCaseData = Readonly<{
  access: CaseSectionAccess;
  studentCase: PlatformStudentCaseSnapshot;
  applications: readonly PlatformApplicationQueueRow[];
  applicationIntakes: Readonly<Record<string, string | null>> | null;
  visa: PlatformCaseVisa | null;
  finance: PlatformCaseFinanceControl | null;
  /** Договор дела (189) — только для доли оплаты в шапке; null — не читался или не прочитан. */
  agreement: CaseAgreement | null;
  studentProfile: PlatformStudentProfileSnapshot | null;
  profileFields: PlatformStudentProfileFieldsSnapshot | null;
  studentApplication: StudentApplication | null;
  documents: PlatformCaseDocumentWorkspace | null;
  contract: PlatformCaseContractWorkspace | null;
  handoff: PlatformStudentCaseHandoffContext | null;
  handoffAcknowledgement: HandoffAcknowledgement;
  /** Читатель «Ждут куратора» без права на само дело (снимок разделов ответил 42501). */
  assignOnly: boolean;
}>;

type FinanceSummary = Pick<
  ProfileDraft,
  "budget" | "currency" | "payments" | "paid" | "remaining" | "paidPercent" | "paidBasis" | "paidRemaining" | "overpaid"
>;

function formatDate(value: string | null, full = false): string | null {
  if (value === null) return null;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? null : (full ? FULL_DAY : DAY).format(date);
}

/**
 * Сумма карточки дела — тем же видом, что в таблице «Оплата» («3 500 USD», копейки — только ненулевые). Прежний
 * «3 500,00 $» на «Обзоре» и в «Обязательствах» расходился с таблицей той же вкладки.
 */
function formatMoney(amountMinor: number, currency: string): string {
  return moneyAmount(String(amountMinor), currency);
}

function financeSummary(finance: PlatformCaseFinanceControl | null): FinanceSummary {
  const currencies = new Set(finance?.obligations.map((item) => item.currency) ?? []);
  const aggregateCurrency = currencies.size === 1
    ? [...currencies][0] ?? null
    : null;
  const totalMinor = finance?.obligations.reduce(
    (sum, item) => sum + item.amountMinor,
    0,
  ) ?? 0;
  const paidMinor = finance?.obligations.reduce(
    (sum, item) => sum + item.totalPaidMinor - item.totalRefundedMinor,
    0,
  ) ?? 0;
  const outstandingMinor = finance?.obligations.reduce(
    (sum, item) => sum + item.outstandingMinor,
    0,
  ) ?? 0;
  const remaining = aggregateCurrency && outstandingMinor > 0
    ? formatMoney(outstandingMinor, aggregateCurrency)
    : null;
  // Доля по графику — запасная: с ценой договора шапка считает от неё (`contractPaymentHeadline`). Вниз, как там:
  // 100 — только когда всё.
  const paidPercent = totalMinor > 0 && aggregateCurrency
    ? Math.max(0, Math.min(100, Math.floor((paidMinor * 100) / totalMinor)))
    : null;

  return {
    budget: aggregateCurrency && totalMinor > 0
      ? formatMoney(totalMinor, aggregateCurrency)
      : null,
    currency: aggregateCurrency,
    payments: (finance?.obligations ?? []).map((obligation) => ({
      id: obligation.paymentObligationId,
      name: obligation.label,
      amount: formatMoney(obligation.amountMinor, obligation.currency),
      // Частично оплаченный платёж: та же оплаченная часть, что строкой оплаты в таблице «Оплата».
      paidPart: obligation.outstandingMinor > 0 && obligation.totalPaidMinor - obligation.totalRefundedMinor > 0
        ? formatMoney(obligation.totalPaidMinor - obligation.totalRefundedMinor, obligation.currency)
        : null,
      state: obligation.status === "paid"
        ? "paid"
        : obligation.overdue || obligation.status === "overdue"
          ? "overdue"
          : "due",
      at: obligation.status === "paid" ? obligation.lastPaymentAt : obligation.dueAt,
    })),
    paid: aggregateCurrency && paidMinor > 0
      ? formatMoney(paidMinor, aggregateCurrency)
      : null,
    remaining,
    paidPercent,
    paidBasis: paidPercent === null ? null : "schedule",
    paidRemaining: remaining,
    overpaid: null,
  };
}

function profileApplications(
  applications: readonly PlatformApplicationQueueRow[],
): PersonProfile["applications"] {
  return applications.map((application) => ({
    id: application.universityApplicationId,
    institution: application.institutionName,
    program: application.programName ?? "программа не указана",
    intake: application.intake ?? "не указано",
    isPrimary: application.isPrimary,
    universityDeadlineOn: application.universityDeadlineOn,
    status: application.status,
    nextAction: null,
    nextActionAt: null,
  }));
}

function profileVisa(visa: PlatformCaseVisa | null): PersonProfile["visa"] {
  return visa
    ? [{
        id: visa.visaCaseId,
        kind: "visa_case",
        status: visa.status,
        due: null,
        blockedReason: visa.note,
      }]
    : [];
}

function caseLinkTargetKey(kind: DocumentCaseLinkTarget["kind"], id: string): string {
  return `${kind}:${id}`;
}

function caseLinkTargetId(slot: PlatformDocumentSlot, index: number): string {
  const link = slot.caseLinks[index];
  if (!link) throw new Error("V3 profile document link projection is inconsistent.");
  if (link.targetKind === "university_application" && link.universityApplicationId) {
    return link.universityApplicationId;
  }
  if (link.targetKind === "visa_case" && link.visaCaseId) return link.visaCaseId;
  throw new Error("V3 profile document link projection is inconsistent.");
}

function profileDocumentCaseLinkTargets(
  slot: PlatformDocumentSlot,
  allowWrite: boolean,
  applications: readonly PlatformApplicationQueueRow[],
  visa: PlatformCaseVisa | null,
): readonly DocumentCaseLinkTarget[] {
  const targets: DocumentCaseLinkTarget[] = applications.map((application) => {
    // Набор, статус и срок — словами wording.ts: в базе `2027-09`, `preparation`, `2027-03-01`.
    const deadline = allDayDate(application.universityDeadlineOn);
    const details = [
      caseIntake(application.intake) ?? "интейк не указан",
      applicationStatus(application.status),
      application.isPrimary ? "основная" : null,
      deadline ? `дедлайн ${deadline}` : null,
      `#${application.universityApplicationId.slice(0, 8)}`,
    ].filter((value): value is string => value !== null);
    return {
      kind: "university_application",
      id: application.universityApplicationId,
      label: `${[application.institutionName, application.programName].filter(Boolean).join(": ")} · ${details.join(" · ")}`,
      linked: false,
      requestId: allowWrite ? randomUUID() : null,
    };
  });
  if (visa) {
    targets.push({
      kind: "visa_case",
      id: visa.visaCaseId,
      label: ["Визовое дело", visaStatus(visa.status)].filter(Boolean).join(" · "),
      linked: false,
      requestId: allowWrite ? randomUUID() : null,
    });
  }

  const knownTargets = new Set(targets.map((target) =>
    caseLinkTargetKey(target.kind, target.id)
  ));
  const linkedTargets = new Set<string>();
  for (const [index, link] of slot.caseLinks.entries()) {
    const key = caseLinkTargetKey(link.targetKind, caseLinkTargetId(slot, index));
    if (!knownTargets.has(key)) {
      throw new Error("V3 profile document link projection is inconsistent.");
    }
    linkedTargets.add(key);
  }

  return Object.freeze(targets.map((target) => Object.freeze({
    ...target,
    linked: linkedTargets.has(caseLinkTargetKey(target.kind, target.id)),
  })));
}

function profileDocuments(
  workspace: PlatformCaseDocumentWorkspace,
  allowUpload: boolean,
  applications: readonly PlatformApplicationQueueRow[],
  visa: PlatformCaseVisa | null,
  allowReview: boolean,
): readonly DocumentGroup[] {
  if (workspace.slots.length === 0 && workspace.removedSlots.length === 0) return [];

  type ActiveGroup = Extract<DocumentGroup, { kind: "active" }>;
  type RemovedGroup = Extract<DocumentGroup, { kind: "removed" }>;

  const groups = new Map<string, ActiveGroup["items"][number][]>();
  for (const slot of workspace.slots) {
    const uploadRequestId = allowUpload ? randomUUID() : null;
    const metadataRequestId = allowUpload ? randomUUID() : null;
    const removalRequestId = allowUpload ? randomUUID() : null;
    const base = {
      id: slot.documentSlotId,
      name: slot.requirementLabel,
      groupLabel: slot.groupLabel,
      kindCode: slot.kindCode,
      groupCode: slot.groupCode,
      intentKind: slot.intentKind,
      version: slot.version,
      status: slot.status,
      uploadRequestId,
      metadataRequestId,
      removalRequestId,
      caseLinkTargets: profileDocumentCaseLinkTargets(
        slot,
        allowUpload,
        applications,
        visa,
      ),
    } as const;
    let item: ActiveGroup["items"][number];
    if (slot.currentVersionId === null) {
      item = {
        ...base,
        presence: "absent" as const,
        currentVersionId: null,
        downloadReady: false as const,
      };
    } else {
      const currentVersion = slot.versions.find(
        (version) => version.isCurrent && version.documentVersionId === slot.currentVersionId,
      );
      if (!currentVersion || slot.currentVersionNumber !== currentVersion.versionNumber) {
        throw new Error("V3 profile document projection is inconsistent.");
      }

      item = {
        ...base,
        presence: "present" as const,
        currentVersionId: currentVersion.documentVersionId,
        currentVersionNumber: currentVersion.versionNumber,
        currentFilename: currentVersion.originalFilename,
        currentVersionCreatedAt: currentVersion.createdAt,
        latestReview: currentVersion.latestReview,
        reviewRequestId: allowReview && slot.status === "submitted" && currentVersion.storageFinalized
          ? randomUUID() : null,
        downloadReady: currentVersion.downloadReady,
      };
    }
    const group = groups.get(slot.groupLabel) ?? [];
    group.push(item);
    groups.set(slot.groupLabel, group);
  }

  // Группы по этапам (409) — в порядке каталога, своя группа без кода — после них (orderDocumentGroupsByStage).
  const activeGroups: ActiveGroup[] = orderDocumentGroupsByStage([...groups.entries()].map(([title, items]) => ({
    kind: "active" as const,
    title,
    items: Object.freeze(items),
  })));

  const removedGroups = new Map<string, RemovedGroup["items"][number][]>();
  for (const slot of workspace.removedSlots) {
    const item: RemovedGroup["items"][number] = Object.freeze({
      id: slot.documentSlotId,
      name: slot.requirementLabel,
      groupLabel: slot.groupLabel,
      intentKind: slot.intentKind,
      removedAt: slot.removedAt,
      removalReason: slot.removalReason,
      versions: Object.freeze(slot.versions.map((version) => Object.freeze({
        id: version.documentVersionId,
        versionNumber: version.versionNumber,
        filename: version.originalFilename,
        submittedBy: version.submittedByDisplayName,
        submittedAt: version.createdAt,
        downloadReady: version.downloadReady,
      }))),
    });
    const group = removedGroups.get(slot.groupLabel) ?? [];
    group.push(item);
    removedGroups.set(slot.groupLabel, group);
  }

  const historyGroups: RemovedGroup[] = [...removedGroups.entries()].map(
    ([title, items]) => ({
      kind: "removed",
      title,
      items: Object.freeze(items),
    }),
  );

  return [...activeGroups, ...historyGroups];
}

function profileFacts(
  studentCase: PlatformStudentCaseSnapshot,
  studentProfile: PlatformStudentProfileSnapshot | null,
): Pick<ProfileDraft, "person" | "study"> {
  if (!studentProfile) return { person: [], study: [] };
  return {
    person: [
      { label: "Дата рождения", field: "date_of_birth", value: studentProfile.dateOfBirth },
      { label: "Гражданство", field: "nationality", value: studentProfile.citizenshipCountry && countryWord(studentProfile.citizenshipCountry) },
      { label: "Страна проживания", field: "country_of_residence", value: studentProfile.residencyCountry && countryWord(studentProfile.residencyCountry) },
      { label: "Язык общения", value: studentProfile.communicationLanguage && COMMUNICATION_LANGUAGES[studentProfile.communicationLanguage] },
      {
        label: "Участники решения",
        value: studentProfile.decisionParticipantLabels.join(", ") || null,
      },
    ],
    study: [
      { label: "Целевая страна", field: "desired_country_of_study", value: caseCountry(studentCase.targetCountry) },
      { label: "Ступень", field: "program_level", value: caseDegree(studentCase.targetDegree) },
      { label: "Направление", field: "field_major", value: caseProgram(studentCase.programDirection) },
      { label: "Интейк", field: "desired_start_date", value: caseIntake(studentCase.intake) },
      { label: "Текущее образование", value: studentProfile.currentEducationSummary },
      { label: "Академический профиль", value: studentProfile.academicSummary },
      { label: "Языковой профиль", value: studentProfile.languageSummary },
      { label: "Бюджет", field: "budget_per_year", value: studentProfile.budgetBand },
    ],
  };
}

/** «Набор» of every application of the case; a failed read never breaks the card. */
async function readApplicationIntakes(
  studentCaseId: string,
): Promise<Readonly<Record<string, string | null>> | null> {
  try {
    const client = await createSupabaseServerClient();
    const response = await client.schema("platform").rpc(
      "staff_case_application_intakes_v1",
      { p_student_case_id: studentCaseId },
    );
    return response.error ? null : parseStaffApplicationIntakes(response.data);
  } catch {
    return null;
  }
}

function admissionsWorkspace(
  data: FullCaseData,
): ProfileAdmissionsWorkspace {
  return {
    studentCaseId: data.studentCase.studentCaseId,
    caseState: data.studentCase.state,
    // Unified workflow S4: CaseHeader used to fetch this separately via the
    // now-deleted route workspace read; the case DTO already carries it.
    direction: data.studentCase.admissionsDirection ?? null,
    documentListKey: caseDocumentChecklistKey(data.studentCase.admissionsDirection, data.studentCase.targetCountry),
    countryCode: studyCountryFromText(data.studentCase.targetCountry)
      ?? (isStudyCountryCode(data.studentCase.admissionsDirection) ? data.studentCase.admissionsDirection : null),
    applications: data.applications,
    applicationIntakes: data.applicationIntakes,
    visa: data.visa,
    finance: data.finance,
    requestIds: {
      createApplication: randomUUID(),
      applications: Object.fromEntries(
        data.applications.map((application) => [
          application.universityApplicationId,
          randomUUID(),
        ]),
      ),
      applicationDetails: Object.fromEntries(
        data.applications.map((application) => [
          application.universityApplicationId,
          randomUUID(),
        ]),
      ),
      applicationIntake: Object.fromEntries(
        data.applications.map((application) => [
          application.universityApplicationId,
          randomUUID(),
        ]),
      ),
      // «Партнёр и решение» (unified workflow S7): own per-application id,
      // distinct from applicationDetails above (a different form, a
      // different RPC).
      partnerDetails: Object.fromEntries(
        data.applications.map((application) => [
          application.universityApplicationId,
          randomUUID(),
        ]),
      ),
      // OTH-4: «Отметить статус» -- own per-application id, distinct form/RPC
      // from applicationDetails above (change_university_application, not
      // update_university_application_details).
      changeStatus: Object.fromEntries(
        data.applications.map((application) => [
          application.universityApplicationId,
          randomUUID(),
        ]),
      ),
      createStops: Object.fromEntries(
        (data.finance?.obligations ?? []).map((obligation) => [
          obligation.paymentObligationId,
          randomUUID(),
        ]),
      ),
      resolveStops: Object.fromEntries(
        (data.finance?.obligations ?? []).flatMap((obligation) =>
          obligation.activeStopFactors.map((stop) => [stop.stopFactorId, randomUUID()]),
        ),
      ),
    },
  };
}

async function loadFullCase(
  actor: ActivePlatformActor,
  studentCase: PlatformStudentCaseSnapshot,
): Promise<FullCaseData> {
  const studentCaseId = studentCase.studentCaseId;
  const client = await createSupabaseServerClient();
  const sectionResponse = await client.schema("platform").rpc("staff_case_access_snapshot", {
    p_organization_id: actor.organizationId, p_student_case_id: studentCaseId,
  });
  // «Ждут куратора» (248, 281): дело без куратора читает и тот, кто назначает
  // ему куратора, хотя case.read.full по самому делу у него нет. Снимок
  // разделов отвечает такому читателю 42501: дело открывается без разделов и
  // без чтений передачи (они требуют того же права), с назначением куратора.
  // Чтение дела (`getPlatformStudentCaseView`, access "full") уже подтвердило право.
  const assignOnly = sectionResponse.error?.code === "42501";
  if (sectionResponse.error && !assignOnly) throw new Error("case_access_unavailable");
  const snapshotAccess: CaseSectionAccess = assignOnly
    ? { documents: false, finance: false, studentProfile: false, contract: false }
    : parseCaseSectionAccess(sectionResponse.data, actor.organizationId, studentCaseId);
  // 17.10.2026: рабочее место документов определено только для дела в работе (113: `active` и
  // `closed`), у «Ждёт куратора» его читать нельзя, а снимок разделов обещает документы любому,
  // у кого есть право.
  const access = caseSectionAccessForState(snapshotAccess, studentCase.state);
  const [
    applicationsPage,
    applicationIntakes,
    visa,
    sections,
    handoff,
    handoffAcknowledgement,
    profileFields,
    studentApplication,
    agreementRead,
  ] = await Promise.all([
    listPlatformApplicationsForStudentCase(actor, studentCaseId, { pageSize: 100 }),
    readApplicationIntakes(studentCaseId),
    getPlatformCaseVisa(actor, studentCaseId),
    readCaseProfileSections(access, {
      finance: () => getPlatformCaseFinanceControl(actor, studentCaseId),
      studentProfile: () => getPlatformStudentProfile(actor, studentCaseId),
      documents: () => getPlatformCaseDocumentWorkspace(actor, studentCaseId),
      contract: () => getPlatformCaseContractWorkspace(actor, studentCaseId),
    }),
    assignOnly ? null : getPlatformStudentCaseHandoffContext(actor, studentCaseId),
    assignOnly
      ? Object.freeze({
          organizationId: actor.organizationId, studentCaseId, assignmentEventId: null, canRespond: false, current: null,
        })
      : getHandoffAcknowledgement(actor, studentCaseId),
    access.studentProfile && staffHasPermission(actor, "profile.read.full")
      ? getPlatformStudentProfileFields(actor, studentCaseId)
      : null,
    access.studentProfile && staffHasPermission(actor, "profile.read.full")
      ? loadStudentApplicationForCase(studentCaseId)
      : null,
    // Отказ или сбой чтения договора приходит статусом, карточка открывается: доля оплаты тогда по графику.
    access.finance ? readCaseAgreement(actor, studentCaseId) : null,
  ]);
  const { documents, contract } = sections;
  if (applicationsPage.hasNext) {
    throw new Error("V3 profile application list exceeds its canonical read window.");
  }
  if (documents && (documents.studentCaseId !== studentCaseId || documents.caseState !== studentCase.state)) {
    throw new Error("V3 profile document workspace does not match the requested case.");
  }
  if (
    access.contract && (!contract ||
    contract.studentCaseId !== studentCaseId ||
    contract.organizationId !== actor.organizationId)
  ) {
    throw new Error("V3 profile contract workspace does not match the requested case.");
  }
  if (
    handoff && (handoff.studentCaseId !== studentCaseId ||
    handoff.organizationId !== actor.organizationId)
  ) {
    throw new Error("V3 profile handoff context does not match the requested case.");
  }
  return {
    ...sections,
    agreement: agreementRead?.status === "ok" ? agreementRead.agreement : null,
    profileFields,
    studentApplication,
    studentCase,
    applications: applicationsPage.rows,
    applicationIntakes,
    visa,
    handoff,
    handoffAcknowledgement,
    assignOnly,
  };
}

function financeStopText(finance: PlatformCaseFinanceControl | null): string | null {
  const stops = finance?.obligations.flatMap((obligation) => obligation.activeStopFactors) ?? [];
  return stops.length > 0 ? stops.map((item) => item.reason).join("; ") : null;
}

function fullCaseDetails(
  actor: ActivePlatformActor,
  data: FullCaseData,
  routeTarget: ProfileRouteTarget,
  contractSignedAt: string | null,
): ProfileDraft {
  const facts = profileFacts(data.studentCase, data.studentProfile);
  const money = { ...financeSummary(data.finance), ...contractPaymentHeadline(data.agreement) };
  const canUpload = data.studentCase.state === "active"
    && !isStaffPreview(actor) && staffHasPermission(actor, "document.upload");
  const contractWorkspace = isStaffPreview(actor) && data.contract
    ? Object.freeze({
        ...data.contract,
        canManageTemplates: false,
        canGenerateContract: false,
        canReviewContract: false,
        canManagePostContract: false,
        canReviewReport: false,
      })
    : data.contract;
  const contract: ProfileContractSnapshot | null = contractWorkspace ? Object.freeze({
    workspace: contractWorkspace,
    handoff: data.handoff,
  }) : null;
  return {
    access: data.access,
    profileFields: isStaffPreview(actor) && data.profileFields
      ? { ...data.profileFields, canInitialize: false, canReview: false, canExport: false }
      : data.profileFields,
    profileFieldSources: profileFieldSourceVersions(data.documents, data.profileFields, isStaffPreview(actor)),
    studentApplication: data.studentApplication,
    routeTarget,
    responsible: data.studentCase.currentCuratorDisplayName,
    provider: null,
    ...facts,
    infoEdit: data.profileFields && !isStaffPreview(actor) && (data.profileFields.canReview || data.profileFields.canInitialize)
      ? studentInfoSections(data.profileFields, data.studentCase, data.studentProfile, staffHasPermission(actor, "case.route.manage"))
      : null,
    documents: data.documents ? profileDocuments(
      data.documents,
      canUpload,
      data.applications,
      data.visa,
      canUpload && !isStaffPreview(actor),
    ) : [],
    otherFiles: [],
    ...money,
    admissions: admissionsWorkspace(data),
    contract,
    handoffAcknowledgement: {
      ...data.handoffAcknowledgement,
      canRespond: !isStaffPreview(actor) && data.handoffAcknowledgement.canRespond,
      requestId: randomUUID(),
    },
    salesHandoffAcknowledgement: null,
    // «Условия продажи» is a lead-card block (plan §5); this branch has no
    // lead profile to attach it to: docs-intake origin, insufficient
    // sales.read, or a direct-admissions case whose lead is `converted` —
    // staff_sales_lead_detail (and the two admissions-gate/handoff reads) only
    // return `open` leads. The block stays null here (see readLeadProfile
    // below); the case card shows no «Данные продажи» (owner, 03.12.2026).
    saleConditions: null,
    // Same scoping as saleConditions above: a full case already exists by
    // definition on this branch, so the lead's cabinet case is not read here.
    leadCabinetCase: null,
    contractSignedAt,
    handedOffBy: data.handoff ? { name: data.handoff.actorDisplayName, at: data.handoff.handedOffAt } : null,
    assignOnly: data.assignOnly,
  };
}

function caseTimeline(studentCase: PlatformStudentCaseSnapshot): PersonProfile["timeline"] {
  return studentCase.handoff
    ? [{
        id: studentCase.handoff.studentCaseOpHandoffId,
        transition: "handoff.handed_off",
        role: studentCase.handoff.responsibleRole,
        at: formatDate(studentCase.handoff.createdAt, true) ?? studentCase.handoff.createdAt,
      }]
    : [];
}

/** Чтения дела, которые маршрут дела стартует сразу после снимка дела и отдаёт ветке лида (см. `readLeadProfile`). */
type KnownCaseReads = Readonly<{
  view: PlatformStudentCaseView;
  fullCaseRead: Promise<FullCaseData>;
}>;

async function readCaseProfile(
  actor: ActivePlatformActor,
  studentCaseId: string,
): Promise<V3ProfileCoreView | null> {
  if (!staffPresentationCan(actor, "admissions.read")) {
    return null;
  }
  // Связь дела с лидом зависит только от номера дела из адреса: читается вместе со снимком дела, а не после
  // него (одним шагом меньше в цепочке чтений; ответ без доступа к делу отбрасывается, сам RPC проверяет права).
  const requestedCaseId = parsePlatformAdmissionsUuid(studentCaseId);
  const viewRead = getPlatformStudentCaseView(actor, studentCaseId);
  const earlyLinks = requestedCaseId === null ? null : listPlatformStudentCaseLeadLinks(actor, [requestedCaseId]);
  earlyLinks?.catch(() => {});
  const view = await viewRead;
  if (view === null || view.access !== "full") return null;

  const canonicalCaseId = view.studentCase.studentCaseId;
  // Разделы дела зависят только от дела, которое мы уже прочли: страница читает их в любом
  // случае (через лид дела или без него), поэтому они стартуют сразу, а не после цепочки «лид, передача, условия» (#speed-students).
  // Один и тот же набор чтений и в той и в другой ветке; отброшенный ответ при сбое ветки лида не оставляет необработанной ошибки.
  const fullCaseRead = loadFullCase(actor, view.studentCase);
  fullCaseRead.catch(() => {});
  const links = earlyLinks !== null && requestedCaseId === canonicalCaseId
    ? await earlyLinks
    : await listPlatformStudentCaseLeadLinks(actor, [canonicalCaseId]);
  const link = links.find((item) => item.studentCaseId === canonicalCaseId) ?? null;

  if (staffPresentationCan(actor, "sales.read") && link) {
    const leadProfile = await readLeadProfile(
      actor,
      link.leadId,
      { leadId: null, studentCaseId: canonicalCaseId },
      canonicalCaseId,
      { view, fullCaseRead },
    );
    if (leadProfile) return leadProfile;
  }

  const data = await fullCaseRead;
  if (link && data.handoff && data.handoff.leadId !== link.leadId) {
    throw new Error("V3 profile handoff lead does not match the canonical case link.");
  }
  const profile: PersonProfile = {
    leadId: link?.leadId ?? null,
    person: data.studentCase.studentDisplayName,
    // Нет лида для чтения (дело прямого студента: его лид `converted`, а лидовые чтения
    // отдают только `open`). Контакты «Сведений» берёт `caseContacts` из полей анкеты;
    // `email` остаётся null намеренно: неподтверждённое значение анкеты почтой клиента не считается.
    email: null,
    phone: null,
    student: true,
    stage: null,
    caseStatus: data.studentCase.state,
    source: null,
    qualification: null,
    arrived: formatDate(data.studentCase.createdAt, true),
    nextAction: data.studentCase.nextAction,
    nextActionAt: null,
    handoff: null,
    applications: profileApplications(data.applications),
    visa: profileVisa(data.visa),
    financeStop: financeStopText(data.finance),
    timeline: caseTimeline(data.studentCase),
  };
  return {
    profile,
    details: {
      ...fullCaseDetails(
        actor,
        data,
        { leadId: null, studentCaseId: canonicalCaseId },
        null,
      ),
    },
    sales: null,
  };
}

async function readLeadProfile(
  actor: ActivePlatformActor,
  leadId: string,
  routeTarget: ProfileRouteTarget,
  expectedStudentCaseId: string | null = null,
  // Дело, уже прочитанное маршрутом дела (`readCaseProfile`): снимок дела и разделы стартовали
  // вместе с чтением лида. Только вместе с `expectedStudentCaseId`; лид без дела по адресу читает всё сам.
  known: KnownCaseReads | null = null,
): Promise<V3ProfileCoreView | null> {
  if (!staffPresentationCan(actor, "sales.read")) return null;
  const lead = await getPlatformSalesLead(actor, leadId);
  if (lead === null) return null;
  // «Передача» (Э2): its own read, in parallel; it never throws — a failed
  // read is `unavailable`, shown as such, never a guessed stage or tick.
  const stripRead = readLeadHandoffStrip(actor, leadId);
  // «Условия продажи» зависят только от лида — чтение (STABLE, 184) идёт
  // вместе с остальными, а ждём его там же, где раньше (план A, 16.10.2026).
  // Сбой виден в той же точке; ранний выход просто отбрасывает ответ.
  const saleConditionsRead = readLeadSaleConditions(actor, leadId);
  saleConditionsRead.catch(() => {});
  // Курс EVO для вопроса «Оплата больше договора» (№14) — только тому, кто правит условия; never throws.
  const evoRatesRead = !isStaffPreview(actor) && staffHasPermission(actor, "lead.sales.workflow.manage")
    ? readSalesEvoRates(actor) : null;
  // Чаты лида называются как в списке WhatsApp (278): имя и номер; never throws.
  const linkedConversationsRead = withWhatsAppTitles(actor, lead.linkedConversations);

  const salesContext = await loadProfileSalesContext(
    expectedStudentCaseId === null ? "lead" : "case",
    {
      readGate: () => getPlatformLeadAdmissionsGate(actor, leadId),
      readHandoff: () => getPlatformLeadAdmissionsHandoff(actor, leadId),
    },
  );
  if (salesContext === null) return null;
  const { gate, handoff } = salesContext;
  // Migration181 can activate a canonical case without a legacy handoff row.
  // An explicit case route has already verified its canonical lead via105.
  const needsCaseDiscovery = handoff.caseId === null && expectedStudentCaseId === null;
  const discoveredCase = needsCaseDiscovery ? await readLeadCabinetCase(actor, leadId) : null;
  let caseId = handoff.caseId ?? expectedStudentCaseId;
  if (discoveredCase) {
    //184 also discovers same-client cases: adopt only an authorized exact lead link.
    const links = await listPlatformStudentCaseLeadLinks(actor, [discoveredCase.studentCaseId]);
    if (links.some((link) => link.studentCaseId === discoveredCase.studentCaseId && link.leadId === leadId)) {
      caseId = discoveredCase.studentCaseId;
    }
  }
  if (expectedStudentCaseId !== null && caseId !== expectedStudentCaseId) return null;
  // Маршрут дела уже прочёл это дело (`caseId === expectedStudentCaseId` проверено выше): повторного чтения нет.
  const caseView = known !== null && caseId === expectedStudentCaseId
    ? known.view
    : caseId ? await getPlatformStudentCaseView(actor, caseId) : null;
  const studentCase = caseView?.access === "full" ? caseView.studentCase : null;
  const salesCase = caseView?.access === "sales_summary" ? caseView.studentCase : null;
  const fullCase = staffPresentationCan(actor, "admissions.read") && studentCase
    ? await (known !== null && studentCase === known.view.studentCase ? known.fullCaseRead : loadFullCase(actor, studentCase))
    : null;
  const salesHandoffAcknowledgement = !fullCase && caseId && handoff.handedOffAt
    ? await getSalesHandoffAcknowledgement(actor, leadId, caseId)
    : null;
  if (fullCase?.handoff && fullCase.handoff.leadId !== lead.leadId) {
    throw new Error("V3 profile handoff lead does not match the requested lead.");
  }
  const applications = fullCase?.applications ?? [];
  const visa = fullCase?.visa ?? null;
  const finance = fullCase?.finance ?? null;
  const strip = await stripRead;
  // A sale saved into an already open cabinet (208) writes its 088 row since
  // migration 258 (and that migration restored the earlier ones). A case that
  // still has none has no handoff snapshot date; the strip dates it by its
  // create receipt.
  const handedOffAt = handoff.handedOffAt
    ?? (strip.status === "available" ? strip.strip.handoff?.completedAt ?? null : null);

  const profile: PersonProfile = {
    leadId: lead.leadId,
    person: lead.clientDisplayName ?? "Лид без имени",
    email: lead.clientEmail,
    phone: lead.clientPhone,
    student: caseId !== null,
    stage: lead.stageKey,
    caseStatus: studentCase?.state ?? salesCase?.state ?? handoff.caseState,
    source: lead.sourceKey,
    qualification: null,
    arrived: formatDate(lead.createdAt, true),
    nextAction: studentCase?.nextAction ?? lead.nextActionText,
    nextActionAt: formatDate(lead.nextActionDueDate),
    handoff: handedOffAt
      ? {
          at: formatDate(handedOffAt, true) ?? handedOffAt,
          contract: gate.contractConfirmed,
          payment: gate.firstPaymentConfirmedAt !== null,
          override: gate.gateState === "overridden",
        }
      : null,
    applications: profileApplications(applications),
    visa: profileVisa(visa),
    financeStop: financeStopText(finance),
    timeline: studentCase ? caseTimeline(studentCase) : [],
  };
  const money = financeSummary(finance);
  // «Кабинет студента» (unified workflow S1): before Admissions takes over
  // a full case, the lead card still needs to show/decide the linked platform
  // анкета. staff_student_application_for_lead_v1 authorizes off the SAME
  // canonical-lead read the rest of this branch already established.
  const leadStudentApplication = fullCase ? null : await loadStudentApplicationForLead(leadId);
  // «Условия продажи» (unified workflow S2): the same card block the report
  // later reads back through platform.create_sales_report_handoff. Keep this
  // same revisioned row available after handoff for linked full-case cards.
  const saleConditions = { ...await saleConditionsRead, evoRates: await evoRatesRead };
  // Кабинет студента (unified workflow S7): whether this lead already
  // has a linked case — regardless of anketa (site/WhatsApp leads never have
  // one) and regardless of admissions.read (a handed-off case the actor can't
  // fully open still shows «Дело создано»).
  const leadCabinetCase = fullCase ? null : needsCaseDiscovery
    ? discoveredCase
    : await readLeadCabinetCase(actor, leadId);
  const details: ProfileDraft = fullCase
    ? {
        ...fullCaseDetails(
          actor,
          fullCase,
          routeTarget,
          gate.contractConfirmedAt ? formatDate(gate.contractConfirmedAt, true) : null,
        ),
        saleConditions,
      }
    : {
        access: { documents: false, finance: false, studentProfile: false, contract: false },
        routeTarget,
        responsible: lead.currentOwnerDisplayName,
        provider: null,
        person: [],
        study: [],
        infoEdit: null,
        profileFields: null,
        studentApplication: leadStudentApplication,
        profileFieldSources: [],
        documents: [],
        otherFiles: [],
        ...money,
        admissions: null,
        contract: null,
        handoffAcknowledgement: null,
        salesHandoffAcknowledgement,
        saleConditions,
        leadCabinetCase,
        contractSignedAt: gate.contractConfirmedAt
          ? formatDate(gate.contractConfirmedAt, true)
          : null,
      };

  return {
    profile,
    details,
    sales: {
      lead,
      leadCreatedAt: lead.createdAt,
      gate,
      handoff: profileSalesHandoffSnapshot(handoff, caseView, isStaffPreview(actor)),
      strip,
      linkedConversations: await linkedConversationsRead,
    },
  };
}

/** A bounded real switcher population; never a fixture or fallback source. */
const PROFILE_CASE_DIRECTORY_KEYS = [
  "case_before_at",
  "case_before_id",
  "case_q",
  "case_status",
  "direction",
  "curator",
  "attention",
] as const;

function singleDirectoryValue(
  value: string | readonly string[] | undefined,
): string | undefined {
  if (typeof value === "string" || value === undefined) return value;
  throw new Error("invalid_profile_case_directory_query");
}

function trimmedDirectoryValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function parseV3ProfileCaseDirectoryParams(
  searchParams: Readonly<
    Record<string, string | readonly string[] | undefined>
  >,
): V3ProfileCaseDirectoryParams {
  const active = PROFILE_CASE_DIRECTORY_KEYS.some(
    (key) => searchParams[key] !== undefined,
  );
  try {
    const beforeAt = singleDirectoryValue(searchParams.case_before_at);
    const beforeId = singleDirectoryValue(searchParams.case_before_id);
    const query = trimmedDirectoryValue(
      singleDirectoryValue(searchParams.case_q),
    );
    const stateCandidate = trimmedDirectoryValue(
      singleDirectoryValue(searchParams.case_status),
    );
    const direction = trimmedDirectoryValue(singleDirectoryValue(searchParams.direction));
    const curatorMembershipId = trimmedDirectoryValue(singleDirectoryValue(searchParams.curator));
    const attention = trimmedDirectoryValue(singleDirectoryValue(searchParams.attention));
    if (direction && direction !== "unknown" && !(ADMISSIONS_DIRECTIONS as readonly string[]).includes(direction)) {
      throw new Error("invalid_profile_case_directory_query");
    }
    if (curatorMembershipId && !parsePlatformAdmissionsUuid(curatorMembershipId)) {
      throw new Error("invalid_profile_case_directory_query");
    }
    if (attention && !(ADMISSIONS_ATTENTION as readonly string[]).includes(attention)) {
      throw new Error("invalid_profile_case_directory_query");
    }
    if (
      stateCandidate &&
      !["pending", "active", "closed"].includes(stateCandidate)
    ) {
      throw new Error("invalid_profile_case_directory_query");
    }
    if ((beforeAt && !beforeId) || (!beforeAt && beforeId)) {
      throw new Error("invalid_profile_case_directory_query");
    }
    if (query && parsePlatformAdmissionsUuid(query) && (beforeAt || beforeId)) {
      throw new Error("invalid_profile_case_directory_query");
    }
    const cursor = beforeAt && beforeId
      ? parsePlatformAdmissionsCursor(beforeAt, beforeId)
      : null;
    if (beforeAt && beforeId && cursor === null) {
      throw new Error("invalid_profile_case_directory_query");
    }
    return Object.freeze({
      active,
      cursor,
      invalid: false,
      query,
      state: stateCandidate as PlatformStudentCaseState | undefined,
      direction: direction as AdmissionsDirection | "unknown" | undefined,
      curatorMembershipId,
      attention: attention as AdmissionsAttention | undefined,
    });
  } catch {
    return Object.freeze({ active, cursor: null, invalid: true });
  }
}

function directoryRow(
  item: PlatformStudentCasePageItem,
  leadIds: ReadonlyMap<string, string>,
  presentationRole: ActivePlatformActor["presentationRole"],
): V3ProfileCaseDirectoryRow {
  if (item.access === "sales_summary") {
    const studentCase = item.studentCase;
    return Object.freeze({
      access: "sales_summary",
      admissionsDisplayName: studentCase.assignedCuratorDisplayName,
      leadId: leadIds.get(studentCase.studentCaseId) ?? null,
      operationalStage: null,
      overdueObligationCount: null,
      overdueTaskCount: null,
      rejectedDocumentCount: null,
      responsibleSalesDisplayName: null,
      state: studentCase.state,
      studentCaseId: studentCase.studentCaseId,
      studentDisplayName: studentCase.studentDisplayName,
      targetCountry: studentCase.targetCountry,
      targetDegree: studentCase.targetDegree,
      updatedAt: studentCase.handoffAt,
      attentionFlags: [],
    });
  }
  if (presentationRole === "sales") {
    const studentCase = item.studentCase;
    return Object.freeze({
      access: "sales_summary",
      admissionsDisplayName: studentCase.currentCuratorDisplayName,
      leadId: leadIds.get(studentCase.studentCaseId) ?? null,
      operationalStage: null,
      overdueObligationCount: null,
      overdueTaskCount: null,
      rejectedDocumentCount: null,
      responsibleSalesDisplayName: null,
      state: studentCase.state,
      studentCaseId: studentCase.studentCaseId,
      studentDisplayName: studentCase.studentDisplayName,
      targetCountry: studentCase.targetCountry,
      targetDegree: studentCase.targetDegree,
      updatedAt: studentCase.handoffAt,
      attentionFlags: [],
    });
  }
  const studentCase = item.studentCase;
  return Object.freeze({
    access: item.access,
    admissionsDisplayName: studentCase.currentCuratorDisplayName,
    leadId: leadIds.get(studentCase.studentCaseId) ?? null,
    operationalStage: studentCase.operationalStage,
    admissionsDirection: studentCase.admissionsDirection ?? null,
    nextAction: studentCase.nextAction,
    nextActionDueOn: studentCase.nextActionDueOn ?? null,
    overdueObligationCount: studentCase.overdueObligationCount,
    overdueTaskCount: studentCase.overdueTaskCount,
    rejectedDocumentCount: studentCase.rejectedDocumentCount,
    responsibleSalesDisplayName: studentCase.responsibleSalesDisplayName,
    state: studentCase.state,
    studentCaseId: studentCase.studentCaseId,
    studentDisplayName: studentCase.studentDisplayName,
    targetCountry: studentCase.targetCountry,
    targetDegree: studentCase.targetDegree,
    updatedAt: studentCase.updatedAt,
    attentionFlags: studentCase.attentionFlags,
  });
}

export async function readV3ProfileCaseDirectory(
  actor: ActivePlatformActor,
  params: V3ProfileCaseDirectoryParams,
): Promise<V3ProfileCaseDirectory> {
  if (params.invalid) {
    return Object.freeze({ hasNext: false, nextCursor: null, rows: [] });
  }
  const exactStudentCaseId = params.query
    ? parsePlatformAdmissionsUuid(params.query)
    : null;
  const page = await listPlatformStudentCases(actor, {
    cursor: params.cursor,
    pageSize: 25,
    query: exactStudentCaseId ? undefined : params.query,
    state: params.state,
    studentCaseId: exactStudentCaseId ?? undefined,
    direction: params.direction,
    curatorMembershipId: params.curatorMembershipId,
    attention: params.attention,
  });
  const canReadSales = staffPresentationCan(actor, "sales.read");
  const links = canReadSales && page.rows.length > 0
    ? await listPlatformStudentCaseLeadLinks(
        actor,
        page.rows.map((item) => item.studentCase.studentCaseId),
      )
    : [];
  const leadIds = new Map(
    links.map((link) => [link.studentCaseId, link.leadId] as const),
  );
  return Object.freeze({
    hasNext: page.hasNext,
    nextCursor: page.nextCursor,
    rows: Object.freeze(
      page.rows.map((item) =>
        directoryRow(item, leadIds, actor.presentationRole)),
    ),
  });
}

/**
 * Compose one profile from exactly one canonical route identity. `id` remains
 * a Sales lead id; Admissions cases use the separate `case` query parameter.
 */
export async function readProfileTarget(
  actor: ActivePlatformActor,
  target: ProfileRouteTarget,
  noteCursor: PlatformCaseNoteCursor | null = null,
  activity?: Readonly<{ cursor: ProfileActivityCursor | null }>,
): Promise<V3ProfileView | null> {
  const subject = target.leadId !== null
    ? Object.freeze({ leadId: target.leadId, studentCaseId: null })
    : target.studentCaseId !== null
      ? Object.freeze({ leadId: null, studentCaseId: target.studentCaseId })
      : null;
  if (subject === null) {
    throw new Error("V3 profile route target is invalid.");
  }

  // Заметки зависят только от адреса (лид или дело) — читаются (STABLE, 117)
  // одновременно с карточкой, а не после неё (план A, 16.10.2026). Нет
  // доступа к карточке — ответ отбрасывается, сбой виден в прежней точке.
  const notesRead = readCaseNotes(actor, subject, { limit: 50, cursor: noteCursor });
  notesRead.catch(() => {});
  const core = target.leadId !== null
    ? await readLeadProfile(actor, target.leadId, target)
    : await readCaseProfile(actor, target.studentCaseId);
  if (core === null) return null;

  const caseId = core.details.admissions?.studentCaseId;
  // Читатель «Ждут куратора» без права на само дело (248/281): журнал дела
  // (`staff_student_case_activity`) ему не отвечает, «История» говорит «нет доступа».
  const assignOnly = core.details.assignOnly === true;
  const [page, history] = await Promise.all([
    notesRead,
    activity && caseId && !assignOnly && staffPresentationCan(actor, "admissions.read")
      ? readProfileActivity(actor, caseId, activity.cursor) : null,
  ]);
  const historyHref = (cursor: ProfileActivityCursor | null) => {
    const params = new URLSearchParams(target.leadId
      ? { id: target.leadId, tab: "history" } : { case: target.studentCaseId!, tab: "history" });
    if (cursor) {
      params.set("activity_before_at", cursor.at);
      params.set("activity_before_id", cursor.id);
    }
    return `/profile?${params}`;
  };
  return Object.freeze({
    ...core,
    profile: history ? Object.freeze({
      ...core.profile, timeline: history.events,
      timelineOlderHref: history.nextCursor ? historyHref(history.nextCursor) : null,
      timelineLatestHref: activity?.cursor ? historyHref(null) : null,
    }) : assignOnly ? Object.freeze({ ...core.profile, timeline: [], timelineForbidden: true }) : core.profile,
    notes: Object.freeze({ subject, page }),
    ...(history ? { activity: Object.freeze({ page: history, cursor: activity?.cursor ?? null }) } : {}),
  });
}
