// Чистая модель экрана «Требования программы»: подписи сроков, правила
// показа заметок, состояние файла у одного требования. Порт чистых частей `ApplicationRequirementsUI.tsx`,
// `ProgramDocumentItem.tsx` и `ProgramDocumentEvidence.tsx` веба; без React и без нативных модулей.
import type { PlatformApplicationStatus } from "@web/lib/platform-application-contract";
import type {
  ApplicationDocumentItemState,
  ApplicationDocumentSubmission,
  ApplicationDocumentUpload,
} from "@web/lib/portal/application-documents";
import type { PortalStrings } from "@web/lib/portal/i18n";
import type { ApplicationRequirementDeadline, ApplicationRequirementItemV2, ApplicationRequirementsV2 } from "@web/lib/portal/application-requirements-v2";

import { PREPARATIONS_RU } from "@/i18n/strings-preparations";

/** Куда ведёт «К моему поступлению»: «Мои программы» на «Главной» (веб: `/portal?view=programs#list`). */
export const PROGRAMS_LIST_ROUTE = "/home?list=programs";

/** `2026-12-31` -> `31.12.2026` (веб: `date.split("-").reverse().join(".")`). */
export function dottedDate(value: string): string {
  return value.split("-").reverse().join(".");
}

/** Срок документа: `31.12.2026, 23:59 (Asia/Bishkek)`; время и пояс только если они есть (веб, `Requirement`). */
export function materialDeadlineLine(deadline: Pick<ApplicationRequirementDeadline, "date" | "time" | "timezone">): string {
  return `${dottedDate(deadline.date)}${deadline.time ? `, ${deadline.time}` : ""}${deadline.timezone ? ` (${deadline.timezone})` : ""}`;
}

/**
 * Как `ProgramDocumentTime` веба: `Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bishkek" })`,
 * то есть «7 окт. 2026 г., 16:05». Поля названы явно (а не стилями): так читается и на Hermes, и в тесте, и текст тот же.
 */
const PROGRAM_MOMENT = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Bishkek",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Момент по Бишкеку (дата, время) с подписью пояса: сайт пишет «(Бишкек)» одним словом в обоих языках (строка `prep.timeZone`). */
export function programTime(value: string): string {
  const date = new Date(value);
  const moment = Number.isFinite(date.valueOf()) ? PROGRAM_MOMENT.format(date) : value;
  return `${moment} ${PREPARATIONS_RU["prep.timeZone"]}`;
}

/** Причины, по которым связь документа с программой недоступна (показываются у требования, остальные - у файла). */
export const ASSOCIATION_REASONS = ["slot_missing", "slot_removed", "application_link_missing", "slot_metadata_changed"] as const;
export type AssociationReason = (typeof ASSOCIATION_REASONS)[number];

export function associationReasons(item: Pick<ApplicationRequirementItemV2, "unavailableReasons">): readonly AssociationReason[] {
  return item.unavailableReasons.filter((reason): reason is AssociationReason => (ASSOCIATION_REASONS as readonly string[]).includes(reason));
}

/**
 * Можно ли открыть начальный список документов: дело на сопровождении (`canSelectPrograms`: `active` и кабинет
 * активирован, как в веб-странице) и программа ещё на подготовке (`ApplicationRequirementsUI.canInitialize`).
 */
export function canInitializeRequirements(canSelectPrograms: boolean, applicationStatus: PlatformApplicationStatus): boolean {
  return canSelectPrograms && applicationStatus === "preparation";
}

/** Какие заметки стоят над списком (веб: `starter`, `confirmed`). */
export function requirementsNotes(current: ApplicationRequirementsV2 | null, eligible: boolean): Readonly<{ starter: boolean; confirmed: boolean }> {
  return {
    starter: current?.origin === "evo_starter" || (current?.state === "uninitialized" && eligible),
    confirmed: current?.configurationState === "confirmed",
  };
}

/** Строка о недоступности файла: известная причина своим текстом, неизвестная - общей строкой `downloadFailed` (веб, `ProgramFileEvidence`). */
export function availabilityText(strings: PortalStrings<"programDocuments">, reason: string): string {
  const key = `availability.${reason}` as keyof typeof strings;
  return strings[key] ?? strings.downloadFailed;
}

export type ItemDocumentView = Readonly<{
  /** Сохранённый, но не отправленный файл (его версия не совпадает с версией отправленного). */
  unsubmittedDraft: ApplicationDocumentUpload | null;
  submission: ApplicationDocumentSubmission | null;
  /** Ничего нет: «Файл ещё не загружен». */
  noFile: boolean;
  /** Есть и отправленный документ, и более новый сохранённый файл. */
  newerDraft: boolean;
}>;

/** Что студент видит у одного требования, пока действий нет (`ProgramDocumentItemSnapshot`: `unsubmittedDraft`). */
export function itemDocumentView(state: Pick<ApplicationDocumentItemState, "savedDraft" | "submission">): ItemDocumentView {
  const draft = state.savedDraft;
  const unsubmittedDraft = draft && draft.file.documentVersionId !== state.submission?.file.documentVersionId ? draft : null;
  return {
    unsubmittedDraft,
    submission: state.submission,
    noFile: unsubmittedDraft === null && state.submission === null,
    newerDraft: unsubmittedDraft !== null && state.submission !== null,
  };
}
