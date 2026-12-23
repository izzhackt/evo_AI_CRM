import "server-only";

import { ADMISSIONS_PIPELINE_STAGES } from "../platform-admissions-pipeline-contract.ts";
import {
  PortalDecodeError,
  STUDENT_PORTAL_CASE_FILE_KINDS,
  STUDENT_PORTAL_DOCUMENT_ACTION_KINDS,
  exactRecord,
  normalizeStudentPortalCaseFile as decodeStudentPortalCaseFile,
  normalizeStudentPortalDocument as decodeStudentPortalDocument,
  normalizeStudentPortalNotification as decodeStudentPortalNotification,
  normalizeStudentPortalOverview as decodeStudentPortalOverview,
  normalizeStudentPortalPayment as decodeStudentPortalPayment,
  requiredTimestamp,
  requiredUuid,
  rows,
  studentPortalTaskActions,
  type DocumentMimeType as StudentPortalDocumentMimeType,
  type StudentPortalAction,
  type StudentPortalCaseFile,
  type StudentPortalCaseFileKind,
  type StudentPortalDocument,
  type StudentPortalDocumentAction,
  type StudentPortalDocumentActionKind,
  type StudentPortalEvoAction,
  type StudentPortalNotification,
  type StudentPortalOverview,
  type StudentPortalPayment,
  type StudentPortalPaymentAction,
} from "../portal/portal-decoders.ts";

// Правила разбора строк RPC живут в одном общем модуле (его же берёт приложение).
// Здесь остаются серверные чтения и обёртки, которые превращают ошибку формы в
// `StudentPortalSourceError`.
export {
  STUDENT_PORTAL_CASE_FILE_KINDS,
  STUDENT_PORTAL_DOCUMENT_ACTION_KINDS,
  type StudentPortalAction,
  type StudentPortalCaseFile,
  type StudentPortalCaseFileKind,
  type StudentPortalDocument,
  type StudentPortalDocumentAction,
  type StudentPortalDocumentActionKind,
  type StudentPortalDocumentMimeType,
  type StudentPortalEvoAction,
  type StudentPortalNotification,
  type StudentPortalOverview,
  type StudentPortalPayment,
  type StudentPortalPaymentAction,
};

export type MarkStudentPortalNotificationReadInput = Readonly<{
  notificationId: string;
  requestId: string;
}>;

export type StudentPortalNotificationReadResult = Readonly<{
  notificationId: string;
  isRead: true;
  readAt: string;
}>;

type RpcResponse = Readonly<{ data: unknown; error: unknown }>;

export type StudentPortalRpcClient = Readonly<{
  schema: (schema: "platform") => Readonly<{
    rpc: (
      functionName: string,
      args?: Readonly<Record<string, unknown>>,
      options?: Readonly<{ get?: boolean }>,
    ) => PromiseLike<RpcResponse>;
  }>;
}>;

export type StudentPortalSourceDependencies = Readonly<{
  client?: StudentPortalRpcClient;
}>;

export class StudentPortalSourceError extends Error {
  constructor() {
    super("Student Portal data is unavailable.");
    this.name = "StudentPortalSourceError";
  }
}

function invalidShape(): never {
  throw new StudentPortalSourceError();
}

function failClosed(error: unknown): never {
  if (error instanceof StudentPortalSourceError) throw error;
  throw new StudentPortalSourceError();
}

/** Общие декодеры бросают `PortalDecodeError`; наружу из веба выходит прежняя `StudentPortalSourceError`. */
function asSourceError<T>(decode: () => T): T {
  try {
    return decode();
  } catch (error) {
    if (error instanceof PortalDecodeError) throw new StudentPortalSourceError();
    throw error;
  }
}

export function normalizeStudentPortalOverview(value: unknown): StudentPortalOverview {
  return asSourceError(() => decodeStudentPortalOverview(value));
}

export function normalizeStudentPortalDocument(value: unknown): StudentPortalDocument {
  return asSourceError(() => decodeStudentPortalDocument(value));
}

export function normalizeStudentPortalCaseFile(value: unknown): StudentPortalCaseFile {
  return asSourceError(() => decodeStudentPortalCaseFile(value));
}

export function normalizeStudentPortalPayment(value: unknown): StudentPortalPayment {
  return asSourceError(() => decodeStudentPortalPayment(value));
}

export function normalizeStudentPortalNotification(value: unknown): StudentPortalNotification {
  return asSourceError(() => decodeStudentPortalNotification(value));
}

function normalizeNotificationReadResult(
  value: unknown,
): StudentPortalNotificationReadResult {
  const row = exactRecord(value, ["notification_id", "is_read", "read_at"]);
  if (row.is_read !== true) return invalidShape();
  return Object.freeze({
    notificationId: requiredUuid(row.notification_id),
    isRead: true,
    readAt: requiredTimestamp(row.read_at),
  });
}

async function getPortalClient(): Promise<StudentPortalRpcClient> {
  const { createSupabaseServerClient } = await import("../supabase/server.ts");
  return await createSupabaseServerClient() as unknown as StudentPortalRpcClient;
}

async function clientFor(
  dependencies: StudentPortalSourceDependencies,
): Promise<StudentPortalRpcClient> {
  return dependencies.client ?? getPortalClient();
}

async function readRpcRows<T>(
  client: StudentPortalRpcClient,
  functionName: string,
  args: Readonly<Record<string, unknown>>,
  normalize: (row: unknown) => T,
  key?: (row: T) => string,
): Promise<readonly T[]> {
  const response = await client.schema("platform").rpc(
    functionName,
    args,
    { get: true },
  );
  if (response.error) return invalidShape();
  return rows(response.data, normalize, key);
}

export async function readStudentPortalOverview(
  dependencies: StudentPortalSourceDependencies = {},
): Promise<StudentPortalOverview | null> {
  try {
    const client = await clientFor(dependencies);
    const [response, payments, boardStage, tasks] = await Promise.all([client.schema("platform").rpc(
      "student_portal_overview_v2",
      {},
      { get: true },
    ), readStudentPortalPayments({ ...dependencies, client }), readStudentPortalBoardStage(client),
    client.schema("platform").rpc("student_portal_tasks", {}, { get: true })]);
    if (
      response.error ||
      tasks.error ||
      !Array.isArray(response.data) ||
      response.data.length > 1
    ) {
      return invalidShape();
    }
    if (response.data.length === 0) return null;
    const overview = normalizeStudentPortalOverview(response.data[0]);
    const choices: StudentPortalAction[] = [...overview.studentActions, ...studentPortalTaskActions(tasks.data)];
    for (const payment of payments) {
      if (payment.outstandingMinor > 0 && !["cancelled", "waived"].includes(payment.status)) {
        choices.push(Object.freeze({ kind: "payment", label: payment.label, dueAt: payment.dueAt,
          amountMinor: payment.outstandingMinor, currency: payment.currency }));
      }
    }
    // Oldest due first: overdue before future, undated documents after dated actions.
    choices.sort((left, right) => {
      const leftDue = left.dueAt ? Date.parse(left.dueAt) : Infinity;
      const rightDue = right.dueAt ? Date.parse(right.dueAt) : Infinity;
      if (leftDue !== rightDue) return leftDue < rightDue ? -1 : 1;
      // Stable ties preserve the document-first choice and the finance RPC's
      // due_at/id order, including distinct obligations with identical labels.
      return 0;
    });
    const studentActions = Object.freeze(choices);
    return Object.freeze({ ...overview, studentAction: studentActions[0] ?? null, studentActions, boardStage });
  } catch (error) {
    return failClosed(error);
  }
}

/** Колонка доски своего дела (357). Сбой, пусто или неизвестное значение — `null`: путь без уточнения, обзор не падает. */
async function readStudentPortalBoardStage(
  client: StudentPortalRpcClient,
): Promise<string | null> {
  try {
    const response = await client.schema("platform").rpc("student_portal_board_stage_v1", {}, { get: true });
    const row: unknown = Array.isArray(response.data) && response.data.length === 1 ? response.data[0] : null;
    const value = !response.error && row && typeof row === "object" ? (row as Record<string, unknown>).board_stage : null;
    return typeof value === "string" && (ADMISSIONS_PIPELINE_STAGES as readonly string[]).includes(value) ? value : null;
  } catch {
    return null;
  }
}

export async function readStudentPortalDocuments(
  dependencies: StudentPortalSourceDependencies = {},
): Promise<readonly StudentPortalDocument[]> {
  try {
    const client = await clientFor(dependencies);
    return await readRpcRows(
      client,
      "student_portal_documents",
      {},
      normalizeStudentPortalDocument,
      (row) => row.documentSlotId,
    );
  } catch (error) {
    return failClosed(error);
  }
}

export async function readStudentPortalCaseFiles(
  dependencies: StudentPortalSourceDependencies = {},
): Promise<readonly StudentPortalCaseFile[]> {
  try {
    const client = await clientFor(dependencies);
    return await readRpcRows(
      client,
      "student_portal_case_files_v1",
      {},
      normalizeStudentPortalCaseFile,
      (row) => `${row.kind}:${row.fileId}`,
    );
  } catch (error) {
    return failClosed(error);
  }
}

/**
 * Страна своих дел (373, правило 338: admissions_direction, иначе код target_country, иначе анкета дела). По ней справка
 * «Пример» показывает требования той страны, по которой поставлен список документов. Сбой или пустой ответ —
 * пустой список: справка берёт выбор студента, как раньше, страница не падает.
 */
export async function readStudentPortalCaseDirections(
  dependencies: StudentPortalSourceDependencies = {},
): Promise<ReadonlyMap<string, string>> {
  try {
    const client = await clientFor(dependencies);
    const response = await client.schema("platform").rpc("student_portal_case_directions_v1", {}, { get: true });
    const directions = new Map<string, string>();
    if (response.error || !Array.isArray(response.data)) return directions;
    for (const row of response.data as readonly unknown[]) {
      if (!row || typeof row !== "object") continue;
      const { student_case_id: caseId, direction } = row as Record<string, unknown>;
      if (typeof caseId === "string" && typeof direction === "string" && direction.length > 0) directions.set(caseId, direction);
    }
    return directions;
  } catch {
    return new Map();
  }
}

export async function readStudentPortalPayments(
  dependencies: StudentPortalSourceDependencies = {},
): Promise<readonly StudentPortalPayment[]> {
  try {
    const client = await clientFor(dependencies);
    return await readRpcRows(
      client,
      "student_portal_finance_v2",
      {},
      normalizeStudentPortalPayment,
    );
  } catch (error) {
    return failClosed(error);
  }
}

export async function readStudentPortalNotifications(
  dependencies: StudentPortalSourceDependencies = {},
): Promise<readonly StudentPortalNotification[]> {
  try {
    const client = await clientFor(dependencies);
    return await readRpcRows(
      client,
      "student_portal_notifications_v2",
      {},
      normalizeStudentPortalNotification,
      (row) => row.notificationId,
    );
  } catch (error) {
    return failClosed(error);
  }
}

export async function markStudentPortalNotificationRead(
  input: MarkStudentPortalNotificationReadInput,
  dependencies: StudentPortalSourceDependencies = {},
): Promise<StudentPortalNotificationReadResult> {
  try {
    const notificationId = requiredUuid(input.notificationId);
    const requestId = requiredUuid(input.requestId);
    const client = await clientFor(dependencies);
    const response = await client.schema("platform").rpc(
      "mark_own_student_portal_notification_read_v2",
      { p_notification_id: notificationId, p_request_id: requestId },
    );
    if (response.error) return invalidShape();
    const result = normalizeNotificationReadResult(response.data);
    return result.notificationId === notificationId ? result : invalidShape();
  } catch (error) {
    return failClosed(error);
  }
}
