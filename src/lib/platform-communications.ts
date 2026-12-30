import { staffCan } from "./platform-access.ts";
import { isDisplayPhone } from "./phone-display.ts";
import type { PlatformActor } from "./platform-auth";
import { hasVisibleText } from "./visible-text.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const TIMESTAMPTZ_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;
const MAX_POSTGRES_BIGINT = "9223372036854775807";
const MAX_PROVIDER_REFERENCE_LENGTH = 512;

const SAFE_REPOSITORY_ERROR_MESSAGE =
  "Platform communications are unavailable.";

export type PlatformConversationQueue = "sales" | "admissions";
type PlatformConversationQueueWire = "sales" | "curator";
export type PlatformConversationStatus = "open" | "closed";
export type PlatformWahaSessionName = "crm_primary";
const RETIRED_WAHA_EVIDENCE_SESSION = "evo-inbox" as const;
// Provider provenance is immutable: old conversations may still name the
// retired session, but only PlatformWahaSessionName is a current runtime target.
export type PlatformWahaEvidenceSessionName =
  | PlatformWahaSessionName
  | typeof RETIRED_WAHA_EVIDENCE_SESSION;
export type PlatformMessageDirection = "inbound" | "outbound";
export type PlatformMessageLanguage = "ru" | "en" | "undetermined";
export type PlatformMessageWahaAckName =
  | "ERROR"
  | "PENDING"
  | "SERVER"
  | "DEVICE"
  | "READ"
  | "PLAYED";
export type PlatformMessageMediaKind =
  | "image"
  | "audio"
  | "video"
  | "pdf"
  | "file";
export type PlatformMessageMediaArchivalStatus =
  | "pending"
  | "processing"
  | "archived"
  | "retryable_error"
  | "terminal_error";

export type PlatformMessageMedia = Readonly<{
  id: string;
  ordinal: number;
  mediaKind: PlatformMessageMediaKind;
  mimeType: string | null;
  fileName: string | null;
  fileSizeBytes: number | null;
  archivalStatus: PlatformMessageMediaArchivalStatus;
  createdAt: string;
  archivedAt: string | null;
}>;

export type PlatformConversationSummary = Readonly<{
  id: string;
  studentCaseId: string | null;
  queue: PlatformConversationQueue;
  status: PlatformConversationStatus;
  subject: string;
  /** null — беседа пришла через Wazzup (миграция 325, у неё свой канал), а не через сессию WAHA. */
  wahaSessionName: PlatformWahaEvidenceSessionName | null;
  kommoAccountId: string | null;
  kommoConversationId: string | null;
  amocrmAccountId: string | null;
  amocrmLeadId: string | null;
  amocrmContactId: string | null;
  createdAt: string;
  sortAt: string;
  lastMessageDirection: PlatformMessageDirection | null;
  lastMessageAt: string | null;
  waitingSince: string | null;
}>;

export type PlatformConversationCommandContext = Readonly<{
  conversationId: string;
  canonicalLeadId: string | null;
  canonicalClientId: string | null;
  studentCaseId: string | null;
}>;

export type PlatformConversationMessage = Readonly<{
  id: string;
  conversationId: string;
  direction: PlatformMessageDirection;
  bodyText: string;
  language: PlatformMessageLanguage;
  studentVisible: boolean;
  wahaSessionName: PlatformWahaEvidenceSessionName | null;
  wahaMessageId: string | null;
  kommoAccountId: string | null;
  kommoConversationId: string | null;
  kommoMessageId: string | null;
  amocrmAccountId: string | null;
  amocrmLeadId: string | null;
  amocrmContactId: string | null;
  createdAt: string;
  media: readonly PlatformMessageMedia[];
  wahaAckName: PlatformMessageWahaAckName | null;
  wahaAckObservedAt: string | null;
}>;

export type PlatformWahaSessionHealth = Readonly<{
  sessionName: PlatformWahaSessionName;
  status: string;
  observedAt: string;
}>;

export type PlatformConversationThread = Readonly<{
  conversation: PlatformConversationSummary;
  messages: readonly PlatformConversationMessage[];
  nextMessageCursor: PlatformConversationCursor | null;
  hasOlderMessages: boolean;
}>;

export type PlatformConversationCursor = Readonly<{
  sortAt: string;
  id: string;
}>;

/**
 * Cursor of the conversation queue. In the «Неотвеченные» order (migration
 * 279) it also carries the group of its row: `waiting` — the chat awaits our
 * answer. In the default order it has none.
 */
export type PlatformConversationQueueCursor = PlatformConversationCursor &
  Readonly<{ waiting?: boolean }>;

export type PlatformPageSlice<T> = Readonly<{
  rows: readonly T[];
  nextCursor: PlatformConversationQueueCursor | null;
  hasNext: boolean;
}>;

export type PlatformConversationPageOptions = Readonly<{
  cursor?: PlatformConversationQueueCursor | null;
  pageSize?: number;
  queue?: PlatformConversationQueue;
  status?: PlatformConversationStatus;
  query?: string;
  waitingOnly?: boolean;
  /** «Неотвеченные» (279): chats awaiting our answer first, then the rest. */
  unansweredFirst?: boolean;
  /** «Мои» (440, 508): only conversations linked to a lead the caller leads; `status` does not apply. */
  mineOnly?: boolean;
}>;

export type PlatformMessagePageOptions = Readonly<{
  cursor?: PlatformConversationCursor | null;
  pageSize?: number;
}>;

type PlatformCommunicationsRpcResponse = Readonly<{
  data: unknown;
  error: unknown;
}>;

type PlatformCommunicationsRpcClient = Readonly<{
  schema: (schema: "platform") => Readonly<{
    rpc: (
      functionName: string,
      args?: Readonly<Record<string, unknown>>,
      options?: Readonly<{ get?: boolean }>,
    ) => PromiseLike<PlatformCommunicationsRpcResponse>;
  }>;
}>;

export type PlatformCommunicationsDependencies = Readonly<{
  client?: PlatformCommunicationsRpcClient;
}>;

/**
 * The same public error is used for authorization, transport and response
 * validation failures so database and provider identifiers never cross the
 * repository boundary.
 */
export class PlatformCommunicationsRepositoryError extends Error {
  constructor() {
    super(SAFE_REPOSITORY_ERROR_MESSAGE);
    this.name = "PlatformCommunicationsRepositoryError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key));
}

export function parsePlatformRouteUuid(value: unknown): string | null {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) return null;

  const normalized = value.toLowerCase();
  return normalized === NIL_UUID ? null : normalized;
}

export function isPlatformConversationId(value: string): boolean {
  return parsePlatformRouteUuid(value) !== null;
}

function parseRequiredText(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  return value;
}

function parseTimestamp(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    !TIMESTAMPTZ_PATTERN.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    return null;
  }
  const calendarDate = value.slice(0, 10);
  const parsedCalendarDate = new Date(`${calendarDate}T00:00:00Z`);
  if (
    !Number.isFinite(parsedCalendarDate.getTime()) ||
    parsedCalendarDate.toISOString().slice(0, 10) !== calendarDate
  ) {
    return null;
  }
  return value;
}

function parseWahaAckName(value: unknown): PlatformMessageWahaAckName | null {
  return value === "ERROR" ||
    value === "PENDING" ||
    value === "SERVER" ||
    value === "DEVICE" ||
    value === "READ" ||
    value === "PLAYED"
    ? value
    : null;
}

function parseWahaAck(
  direction: unknown,
  name: unknown,
  observedAt: unknown,
): Readonly<{
  name: PlatformMessageWahaAckName | null;
  observedAt: string | null;
}> | null {
  if (name === null && observedAt === null) {
    return { name: null, observedAt: null };
  }

  const parsedName = parseWahaAckName(name);
  const parsedObservedAt = parseTimestamp(observedAt);
  if (direction !== "outbound" || parsedName === null || parsedObservedAt === null) {
    return null;
  }

  return { name: parsedName, observedAt: parsedObservedAt };
}

function parseOptionalProviderText(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;

  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    normalized.length > MAX_PROVIDER_REFERENCE_LENGTH
  ) {
    return undefined;
  }
  return normalized;
}

function parseOptionalProviderInteger(
  value: unknown,
): string | null | undefined {
  if (value === null) return null;

  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0
      ? String(value)
      : undefined;
  }

  if (
    typeof value === "string" &&
    POSITIVE_INTEGER_PATTERN.test(value) &&
    (value.length < MAX_POSTGRES_BIGINT.length ||
      (value.length === MAX_POSTGRES_BIGINT.length &&
        value <= MAX_POSTGRES_BIGINT))
  ) {
    return value;
  }

  return undefined;
}

function parseOptionalNonNegativeInteger(
  value: unknown,
): number | null | undefined {
  if (value === null) return null;
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  ) {
    return value;
  }
  return undefined;
}

function parseRequiredNonNegativeInteger(value: unknown): number | undefined {
  if (value === null) return undefined;
  const parsed = parseOptionalNonNegativeInteger(value);
  return parsed === null ? undefined : parsed;
}

function parseOptionalMimeType(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;

  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 255) return undefined;
  return normalized;
}

function parseOptionalFileName(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;

  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 255) return undefined;
  return normalized;
}

function parseMediaKind(value: unknown): PlatformMessageMediaKind | null {
  return value === "image" ||
    value === "audio" ||
    value === "video" ||
    value === "pdf" ||
    value === "file"
    ? value
    : null;
}

function parseMediaArchivalStatus(
  value: unknown,
): PlatformMessageMediaArchivalStatus | null {
  return value === "pending" ||
    value === "processing" ||
    value === "archived" ||
    value === "retryable_error" ||
    value === "terminal_error"
    ? value
    : null;
}

function parseMessageMedia(
  value: unknown,
): readonly PlatformMessageMedia[] | null {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 16) return null;

  const seenIds = new Set<string>();
  const seenOrdinals = new Set<number>();

  return value.map((entry) => {
    if (!isRecord(entry)) return invalidShape();

    const id = parsePlatformRouteUuid(entry.id);
    const ordinal = parseRequiredNonNegativeInteger(entry.ordinal);
    const mediaKind = parseMediaKind(entry.media_kind);
    const mimeType = parseOptionalMimeType(entry.mime_type);
    const fileName = parseOptionalFileName(entry.file_name);
    const fileSizeBytes = parseOptionalNonNegativeInteger(entry.file_size_bytes);
    const archivalStatus = parseMediaArchivalStatus(entry.archival_status);
    const createdAt = parseTimestamp(entry.created_at);
    const archivedAt =
      entry.archived_at === null ? null : parseTimestamp(entry.archived_at);

    if (
      id === null ||
      ordinal === undefined ||
      mediaKind === null ||
      mimeType === undefined ||
      fileName === undefined ||
      fileSizeBytes === undefined ||
      archivalStatus === null ||
      createdAt === null ||
      archivedAt === undefined ||
      seenIds.has(id) ||
      seenOrdinals.has(ordinal) ||
      (archivalStatus === "archived" && archivedAt === null) ||
      (archivalStatus !== "archived" && archivedAt !== null)
    ) {
      return invalidShape();
    }

    seenIds.add(id);
    seenOrdinals.add(ordinal);

    return Object.freeze({
      id,
      ordinal,
      mediaKind,
      mimeType,
      fileName,
      fileSizeBytes,
      archivalStatus,
      createdAt,
      archivedAt,
    });
  });
}

function invalidShape(): never {
  throw new PlatformCommunicationsRepositoryError();
}

function failClosed(error: unknown): never {
  if (error instanceof PlatformCommunicationsRepositoryError) throw error;
  throw new PlatformCommunicationsRepositoryError();
}

function normalizePageSize(value: number | undefined, fallback: number): number {
  return Number.isSafeInteger(value) && value && value > 0 && value <= 100
    ? value
    : fallback;
}

function normalizeConversationQuery(value: string | undefined): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string") return invalidShape();
  const normalized = value.trim();
  if (normalized.length > 200) return invalidShape();
  return normalized || null;
}

function compactGetRpcArgs(
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(args).filter(([, value]) => value !== null && value !== undefined),
  );
}

export function parsePlatformConversationCursor(
  sortAt: unknown,
  id: unknown,
): PlatformConversationCursor | null {
  const parsedSortAt = parseTimestamp(sortAt);
  const parsedId = parsePlatformRouteUuid(id);
  return parsedSortAt && parsedId
    ? Object.freeze({ sortAt: parsedSortAt, id: parsedId })
    : null;
}

export function parsePlatformWahaSessionName(
  value: unknown,
): PlatformWahaSessionName | null {
  return value === "crm_primary" ? value : null;
}

// This parser is read-only provenance handling. Provider health, reconciliation
// and outbound commands continue to use parsePlatformWahaSessionName above.
function parseHistoricalOrCurrentWahaEvidenceSessionName(
  value: unknown,
): PlatformWahaEvidenceSessionName | null {
  return value === "crm_primary" || value === RETIRED_WAHA_EVIDENCE_SESSION
    ? value
    : null;
}

const PLATFORM_CONVERSATION_SUMMARY_KEYS = Object.freeze([
  "conversation_id",
  "student_case_id",
  "queue",
  "status",
  "subject",
  "waha_session_name",
  "kommo_account_id",
  "kommo_conversation_id",
  "amocrm_account_id",
  "amocrm_lead_id",
  "amocrm_contact_id",
  "created_at",
  "sort_at",
  "last_message_direction",
  "last_message_at",
  "waiting_since",
]);

/**
 * Converts the unknown PostgREST row into the only shape accepted by the UI.
 * It is exported so the boundary contract can be unit-tested without a live
 * database.
 */
export function normalizePlatformConversationSummary(
  value: unknown,
): PlatformConversationSummary {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, PLATFORM_CONVERSATION_SUMMARY_KEYS)
  ) {
    return invalidShape();
  }

  const id = parsePlatformRouteUuid(value.conversation_id);
  const studentCaseId =
    value.student_case_id === null
      ? null
      : parsePlatformRouteUuid(value.student_case_id);
  const subject = parseRequiredText(value.subject);
  // Беседа Wazzup (325) приходит без сессии WAHA: `null` - допустимая форма, чужое слово - нет.
  const wahaSessionName =
    value.waha_session_name === null
      ? null
      : parseHistoricalOrCurrentWahaEvidenceSessionName(value.waha_session_name);
  const kommoAccountId = parseOptionalProviderInteger(value.kommo_account_id);
  const kommoConversationId = parseOptionalProviderText(
    value.kommo_conversation_id,
  );
  const amocrmAccountId = parseOptionalProviderInteger(
    value.amocrm_account_id,
  );
  const amocrmLeadId = parseOptionalProviderInteger(value.amocrm_lead_id);
  const amocrmContactId = parseOptionalProviderInteger(
    value.amocrm_contact_id,
  );
  const createdAt = parseTimestamp(value.created_at);
  const sortAt = parseTimestamp(value.sort_at);
  const lastMessageDirection =
    value.last_message_direction === null
      ? null
      : value.last_message_direction === "inbound" ||
          value.last_message_direction === "outbound"
        ? value.last_message_direction
        : undefined;
  const lastMessageAt =
    value.last_message_at === null
      ? null
      : parseTimestamp(value.last_message_at);
  const waitingSince =
    value.waiting_since === null
      ? null
      : parseTimestamp(value.waiting_since);
  const queue: PlatformConversationQueue | null =
    value.queue === "sales"
      ? "sales"
      : value.queue === "curator"
        ? "admissions"
        : null;

  if (
    id === null ||
    (value.student_case_id !== null && studentCaseId === null) ||
    queue === null ||
    (value.status !== "open" && value.status !== "closed") ||
    subject === null ||
    (value.waha_session_name !== null && wahaSessionName === null) ||
    kommoAccountId === undefined ||
    kommoConversationId === undefined ||
    amocrmAccountId === undefined ||
    amocrmLeadId === undefined ||
    amocrmContactId === undefined ||
    createdAt === null ||
    sortAt === null ||
    lastMessageDirection === undefined ||
    (value.last_message_at !== null && lastMessageAt === null) ||
    (value.waiting_since !== null && waitingSince === null) ||
    (lastMessageDirection === null) !== (lastMessageAt === null) ||
    (lastMessageDirection === "inbound") !== (waitingSince !== null) ||
    (waitingSince !== null &&
      lastMessageAt !== null &&
      new Date(waitingSince).valueOf() > new Date(lastMessageAt).valueOf())
  ) {
    return invalidShape();
  }

  return {
    id,
    studentCaseId,
    queue,
    status: value.status,
    subject,
    wahaSessionName,
    kommoAccountId,
    kommoConversationId,
    amocrmAccountId,
    amocrmLeadId,
    amocrmContactId,
    createdAt,
    sortAt,
    lastMessageDirection,
    lastMessageAt,
    waitingSince,
  };
}

function toPlatformConversationQueueWire(
  queue: PlatformConversationQueue | undefined,
): PlatformConversationQueueWire | null {
  if (queue === undefined) return null;
  return queue === "admissions" ? "curator" : queue;
}

const PLATFORM_CONVERSATION_COMMAND_CONTEXT_KEYS = Object.freeze([
  "conversation_id",
  "canonical_lead_id",
  "canonical_client_id",
  "student_case_id",
]);

/**
 * Parses the narrow command-routing projection for one selected conversation.
 * Canonical ids may be absent, but they must never be synthesized from a
 * provider id or accepted in a malformed shape.
 */
export function normalizePlatformConversationCommandContext(
  value: unknown,
): PlatformConversationCommandContext {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, PLATFORM_CONVERSATION_COMMAND_CONTEXT_KEYS)
  ) {
    return invalidShape();
  }

  const conversationId = parsePlatformRouteUuid(value.conversation_id);
  const canonicalLeadId =
    value.canonical_lead_id === null
      ? null
      : parsePlatformRouteUuid(value.canonical_lead_id);
  const canonicalClientId =
    value.canonical_client_id === null
      ? null
      : parsePlatformRouteUuid(value.canonical_client_id);
  const studentCaseId =
    value.student_case_id === null
      ? null
      : parsePlatformRouteUuid(value.student_case_id);

  if (
    conversationId === null ||
    (value.canonical_lead_id !== null && canonicalLeadId === null) ||
    (value.canonical_client_id !== null && canonicalClientId === null) ||
    (value.student_case_id !== null && studentCaseId === null)
  ) {
    return invalidShape();
  }

  return Object.freeze({
    conversationId,
    canonicalLeadId,
    canonicalClientId,
    studentCaseId,
  });
}

/**
 * Converts and validates one message projection returned by the authenticated
 * platform RPC.
 */
export function normalizePlatformConversationMessage(
  value: unknown,
): PlatformConversationMessage {
  if (!isRecord(value)) return invalidShape();

  const id = parsePlatformRouteUuid(value.message_id);
  const conversationId = parsePlatformRouteUuid(value.conversation_id);
  const bodyText = parseRequiredText(value.body_text);
  const wahaSessionName =
    value.waha_session_name === null
      ? null
      : parseHistoricalOrCurrentWahaEvidenceSessionName(
          value.waha_session_name,
        );
  const wahaMessageId = parseOptionalProviderText(value.waha_message_id);
  const kommoAccountId = parseOptionalProviderInteger(value.kommo_account_id);
  const kommoConversationId = parseOptionalProviderText(
    value.kommo_conversation_id,
  );
  const kommoMessageId = parseOptionalProviderText(value.kommo_message_id);
  const amocrmAccountId = parseOptionalProviderInteger(
    value.amocrm_account_id,
  );
  const amocrmLeadId = parseOptionalProviderInteger(value.amocrm_lead_id);
  const amocrmContactId = parseOptionalProviderInteger(
    value.amocrm_contact_id,
  );
  const createdAt = parseTimestamp(value.created_at);
  const media = parseMessageMedia(value.media);
  const wahaAck = parseWahaAck(
    value.direction,
    value.waha_ack_name,
    value.waha_ack_observed_at,
  );

  if (
    id === null ||
    conversationId === null ||
    (value.direction !== "inbound" && value.direction !== "outbound") ||
    bodyText === null ||
    (value.language !== "ru" &&
      value.language !== "en" &&
      value.language !== "undetermined") ||
    typeof value.student_visible !== "boolean" ||
    (value.waha_session_name !== null && wahaSessionName === null) ||
    wahaMessageId === undefined ||
    kommoAccountId === undefined ||
    kommoConversationId === undefined ||
    kommoMessageId === undefined ||
    amocrmAccountId === undefined ||
    amocrmLeadId === undefined ||
    amocrmContactId === undefined ||
    createdAt === null ||
    media === null ||
    wahaAck === null
  ) {
    return invalidShape();
  }

  return Object.freeze({
    id,
    conversationId,
    direction: value.direction,
    bodyText,
    language: value.language,
    studentVisible: value.student_visible,
    wahaSessionName,
    wahaMessageId,
    kommoAccountId,
    kommoConversationId,
    kommoMessageId,
    amocrmAccountId,
    amocrmLeadId,
    amocrmContactId,
    createdAt,
    media,
    wahaAckName: wahaAck.name,
    wahaAckObservedAt: wahaAck.observedAt,
  });
}

/**
 * Accepts only the bounded current WAHA health tuple returned by the
 * organization-scoped RPC. Provider payloads and identifiers are never read.
 */
export function normalizePlatformWahaSessionHealth(
  value: unknown,
): PlatformWahaSessionHealth {
  if (!isRecord(value)) return invalidShape();

  const sessionName = parsePlatformWahaSessionName(value.waha_session_name);
  const status = parseRequiredText(value.status);
  const observedAt = parseTimestamp(value.observed_at);
  if (
    sessionName === null ||
    status === null ||
    !/^[A-Z][A-Z0-9_]{0,63}$/.test(status) ||
    observedAt === null
  ) {
    return invalidShape();
  }

  return Object.freeze({ sessionName, status, observedAt });
}

function requireMessagingOrganization(actor: PlatformActor): string {
  if (
    (!staffCan(actor, "messaging.read")) ||
    parsePlatformRouteUuid(actor.organizationId) === null
  ) {
    return invalidShape();
  }

  return actor.organizationId.toLowerCase();
}

async function getPlatformClient(
  injected?: PlatformCommunicationsRpcClient,
): Promise<PlatformCommunicationsRpcClient> {
  if (injected) return injected;

  // The dynamic import keeps the pure response validators testable in Node.
  // Repository calls still load the request-scoped Next.js server client and
  // can never fall back to the browser client or a service-role credential.
  if (typeof window !== "undefined") return invalidShape();

  const { createSupabaseServerClient } = await import("./supabase/server");
  return createSupabaseServerClient() as unknown as PlatformCommunicationsRpcClient;
}

function normalizeConversationRows(
  value: unknown,
): PlatformConversationSummary[] {
  if (!Array.isArray(value)) return invalidShape();

  const seenIds = new Set<string>();
  return value.map((row) => {
    const conversation = normalizePlatformConversationSummary(row);
    if (seenIds.has(conversation.id)) return invalidShape();
    seenIds.add(conversation.id);
    return conversation;
  });
}

function normalizeMessageRows(
  value: unknown,
  conversationId: string,
): PlatformConversationMessage[] {
  if (!Array.isArray(value)) return invalidShape();

  const seenIds = new Set<string>();
  return value.map((row) => {
    const message = normalizePlatformConversationMessage(row);
    if (
      message.conversationId !== conversationId ||
      seenIds.has(message.id)
    ) {
      return invalidShape();
    }
    seenIds.add(message.id);
    return message;
  });
}

export async function listPlatformConversations(
  actor: PlatformActor,
  options?: PlatformConversationPageOptions,
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<PlatformPageSlice<PlatformConversationSummary>> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const pageSize = normalizePageSize(options?.pageSize, 50);
    const cursor = options?.cursor ?? null;
    const query = normalizeConversationQuery(options?.query);
    const waitingOnly = options?.waitingOnly ?? false;
    if (typeof waitingOnly !== "boolean") return invalidShape();
    const unansweredFirst = options?.unansweredFirst ?? false;
    if (typeof unansweredFirst !== "boolean") return invalidShape();
    // The «Неотвеченные» cursor names its row's group; the default one never does.
    if (
      unansweredFirst
        ? cursor !== null && typeof cursor.waiting !== "boolean"
        : cursor?.waiting !== undefined
    ) {
      return invalidShape();
    }
    const mineOnly = options?.mineOnly ?? false;
    if (typeof mineOnly !== "boolean") return invalidShape();
    const client = await getPlatformClient(dependencies.client);
    const shared = {
      p_organization_id: organizationId,
      p_limit: pageSize + 1,
      p_before_sort_at: cursor?.sortAt ?? null,
      p_before_conversation_id: cursor?.id ?? null,
      p_query: query,
      p_waiting_only: waitingOnly,
      // Sent only in «Неотвеченные»: the default call is exactly 122's.
      p_unanswered_first: unansweredFirst ? true : null,
      p_before_waiting: unansweredFirst ? cursor?.waiting ?? null : null,
    };
    const response = await client.schema("platform").rpc(
      mineOnly ? "staff_communication_mine_page" : "staff_communication_page",
      compactGetRpcArgs(
        mineOnly
          ? { ...shared, p_queue: toPlatformConversationQueueWire(options?.queue) }
          : {
              ...shared,
              p_queue: toPlatformConversationQueueWire(options?.queue),
              p_status: options?.status ?? null,
              p_conversation_id: null,
            },
      ),
      { get: true },
    );

    if (response.error) return invalidShape();

    // The RPC orders by the latest guarded conversation or persisted message,
    // then id («Неотвеченные»: awaiting chats first). Preserve that
    // authoritative queue order rather than inventing a weaker client-side
    // ordering.
    if (!Array.isArray(response.data)) return invalidShape();
    const seenIds = new Set<string>();
    // «Мои» (440): every row carries three «resume» columns. They are filled only on the row without a conversation that
    // the database adds at its scan cap to say where to resume, and are no part of a chat row.
    let resumeCursor: PlatformConversationQueueCursor | null = null;
    const dataRows = response.data.flatMap((raw: unknown) => {
      if (!mineOnly || !isRecord(raw)) return [raw];
      const { resume_sort_at: sortAt, resume_conversation_id: id, resume_waiting: waiting, ...row } = raw;
      if (row.conversation_id !== null) return [row];
      const parsed = typeof sortAt === "string" && typeof id === "string" ? parsePlatformConversationCursor(sortAt, id) : null;
      if (parsed === null || (unansweredFirst && typeof waiting !== "boolean")) return invalidShape();
      resumeCursor = unansweredFirst ? Object.freeze({ ...parsed, waiting: waiting === true }) : parsed;
      return [];
    });
    const normalized = dataRows.map((raw) => {
      if (!isRecord(raw)) return invalidShape();
      const row = normalizePlatformConversationSummary(raw);
      const rowCursor = parsePlatformConversationCursor(row.sortAt, row.id);
      if (rowCursor === null || seenIds.has(row.id)) return invalidShape();
      seenIds.add(row.id);
      const queueCursor: PlatformConversationQueueCursor = unansweredFirst
        ? Object.freeze({ ...rowCursor, waiting: row.waitingSince !== null })
        : rowCursor;
      return Object.freeze({ row, cursor: queueCursor });
    });
    const hasNext = normalized.length > pageSize;
    const page = normalized.slice(0, pageSize);
    return {
      rows: page.map((entry) => entry.row),
      nextCursor: hasNext ? page.at(-1)?.cursor ?? null : resumeCursor,
      hasNext: hasNext || resumeCursor !== null,
    };
  } catch (error) {
    return failClosed(error);
  }
}

/** A chat found by the text of one of its messages (431). */
export type PlatformConversationMessageHit = Readonly<{
  conversationId: string;
  messageId: string;
  /** When the newest matching message of the chat was written. */
  messageAt: string;
  /** Chat subject; the person's name comes from the contacts read, not from here. */
  subject: string;
  /** Up to 120 characters around the match, line breaks collapsed. */
  snippet: string;
}>;

export const PLATFORM_MESSAGE_SEARCH_MIN = 3;
export const PLATFORM_MESSAGE_SEARCH_MAX = 100;
const PLATFORM_MESSAGE_SEARCH_LIMIT = 50;

/**
 * Chats whose message text contains `query` (migration 431): the newest matching message of each chat, newest chat
 * first, only chats the caller reads in full. An add-on to the list, so it is tolerant: a query outside 3..100
 * characters, an RPC error (for example before 431 is applied) or a row of a wrong shape gives fewer hits, never an
 * error for the page; extra keys in a row are ignored. Programming errors in the actor still fail closed.
 */
export async function searchPlatformConversationMessages(
  actor: PlatformActor,
  options: Readonly<{ query: string; limit?: number; queue?: PlatformConversationQueue }>,
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<readonly PlatformConversationMessageHit[]> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const query = typeof options.query === "string" ? options.query.trim() : "";
    if (query.length < PLATFORM_MESSAGE_SEARCH_MIN || query.length > PLATFORM_MESSAGE_SEARCH_MAX) return [];
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 20) || 20, 1), PLATFORM_MESSAGE_SEARCH_LIMIT);
    const client = await getPlatformClient(dependencies.client);
    const response = await client.schema("platform").rpc(
      "staff_communication_message_search",
      compactGetRpcArgs({
        p_organization_id: organizationId,
        p_query: query,
        p_limit: limit,
        p_queue: toPlatformConversationQueueWire(options.queue),
      }),
      { get: true },
    );
    if (response.error || !Array.isArray(response.data)) return [];
    const seen = new Set<string>();
    const hits: PlatformConversationMessageHit[] = [];
    for (const raw of response.data) {
      if (!isRecord(raw)) continue;
      const conversationId = parsePlatformRouteUuid(raw.conversation_id);
      const messageId = parsePlatformRouteUuid(raw.message_id);
      const messageAt = parseTimestamp(raw.message_at);
      if (conversationId === null || messageId === null || messageAt === null || seen.has(conversationId)) continue;
      if (typeof raw.snippet !== "string" || raw.snippet === "") continue;
      seen.add(conversationId);
      hits.push(Object.freeze({
        conversationId,
        messageId,
        messageAt,
        subject: typeof raw.subject === "string" ? raw.subject : "",
        snippet: raw.snippet.slice(0, 200),
      }));
    }
    return Object.freeze(hits.slice(0, limit));
  } catch (error) {
    return failClosed(error);
  }
}

export async function getPlatformConversationThread(
  actor: PlatformActor,
  id: string,
  options?: PlatformMessagePageOptions,
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<PlatformConversationThread | null> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const conversationId = parsePlatformRouteUuid(id);
    if (conversationId === null) return null;

    const client = await getPlatformClient(dependencies.client);
    const summaryResponse = await client
      .schema("platform")
      .rpc("staff_communication_snapshot", {
        p_organization_id: organizationId,
        p_conversation_id: conversationId,
      }, { get: true });

    if (
      summaryResponse.error ||
      !Array.isArray(summaryResponse.data) ||
      summaryResponse.data.length > 1
    ) {
      return invalidShape();
    }

    const conversations = normalizeConversationRows(summaryResponse.data);
    const conversation = conversations[0] ?? null;

    // Absence from the RLS-scoped queue is deliberately indistinguishable
    // from a nonexistent conversation.
    if (conversation === null) return null;

    const pageSize = normalizePageSize(options?.pageSize, 100);
    const cursor = options?.cursor ?? null;
    const messagesResponse = await client.schema("platform").rpc(
      "staff_conversation_message_page",
      compactGetRpcArgs({
        p_organization_id: organizationId,
        p_conversation_id: conversationId,
        p_limit: pageSize + 1,
        p_before_created_at: cursor?.sortAt ?? null,
        p_before_message_id: cursor?.id ?? null,
      }),
      { get: true },
    );

    if (messagesResponse.error) return invalidShape();

    // The RPC returns newest-first so the keyset can move toward older data.
    // Reverse only the visible page for the transcript's chronological UI.
    const newestFirst = normalizeMessageRows(
      messagesResponse.data,
      conversationId,
    );
    const hasOlderMessages = newestFirst.length > pageSize;
    const pageNewestFirst = newestFirst.slice(0, pageSize);
    const oldestVisible = pageNewestFirst.at(-1);

    return {
      conversation,
      messages: [...pageNewestFirst].reverse(),
      nextMessageCursor: hasOlderMessages && oldestVisible
        ? Object.freeze({ sortAt: oldestVisible.createdAt, id: oldestVisible.id })
        : null,
      hasOlderMessages,
    };
  } catch (error) {
    return failClosed(error);
  }
}

/**
 * One conversation's queue summary (subject, queue, status) through the same
 * guarded snapshot the thread reader uses, without its messages. null — not
 * visible to this member (indistinguishable from nonexistent). Used where a
 * screen names chats it got only ids for (the autoresponder journal, P4).
 */
export async function getPlatformConversationSummary(
  actor: PlatformActor,
  id: string,
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<PlatformConversationSummary | null> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const conversationId = parsePlatformRouteUuid(id);
    if (conversationId === null) return null;
    const client = await getPlatformClient(dependencies.client);
    const response = await client
      .schema("platform")
      .rpc("staff_communication_snapshot", {
        p_organization_id: organizationId,
        p_conversation_id: conversationId,
      }, { get: true });
    if (response.error || !Array.isArray(response.data) || response.data.length > 1) {
      return invalidShape();
    }
    const conversation = normalizeConversationRows(response.data)[0] ?? null;
    return conversation !== null && conversation.id === conversationId ? conversation : null;
  } catch (error) {
    return failClosed(error);
  }
}

export async function getPlatformConversationCommandContext(
  actor: PlatformActor,
  id: string,
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<PlatformConversationCommandContext | null> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const conversationId = parsePlatformRouteUuid(id);
    if (conversationId === null) return null;

    const client = await getPlatformClient(dependencies.client);
    const response = await client
      .schema("platform")
      .rpc("staff_communication_command_context", {
        p_organization_id: organizationId,
        p_conversation_id: conversationId,
      }, { get: true });

    if (
      response.error ||
      !Array.isArray(response.data) ||
      response.data.length > 1
    ) {
      return invalidShape();
    }

    if (response.data.length === 0) return null;
    const context = normalizePlatformConversationCommandContext(
      response.data[0],
    );
    return context.conversationId === conversationId ? context : invalidShape();
  } catch (error) {
    return failClosed(error);
  }
}

export async function getPlatformWahaSessionHealth(
  actor: PlatformActor,
  sessionName: PlatformWahaSessionName,
): Promise<PlatformWahaSessionHealth | null> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const requestedSessionName = parsePlatformWahaSessionName(sessionName);
    if (requestedSessionName === null) return invalidShape();
    const client = await getPlatformClient();
    const response = await client
      .schema("platform")
      .rpc("staff_waha_session_health", {
        p_organization_id: organizationId,
        p_waha_session_name: requestedSessionName,
      }, {
        get: true,
      });

    if (response.error || !Array.isArray(response.data) || response.data.length > 1) {
      return invalidShape();
    }

    if (response.data.length === 0) return null;
    const health = normalizePlatformWahaSessionHealth(response.data[0]);
    return health.sessionName === requestedSessionName ? health : invalidShape();
  } catch (error) {
    return failClosed(error);
  }
}

// ---------------------------------------------------------------------------
// «Продажи → WhatsApp» as a chat (migration 266, owner decision 06.10.2026).
// The v2 message page adds where a message came from and, for a CRM reply,
// who wrote it; the chat state names the latest customer message (the only
// source a reply may bind to) and the sends that are not accepted yet. Both
// readers carry the guards of the v1 page; nothing here reads a provider id.
// ---------------------------------------------------------------------------

export type PlatformWhatsAppMessageOrigin =
  | "client"
  | "crm"
  /**
   * The night autoresponder (P4, plan «ИИ-агент» §11): sent through the same
   * manual-send path, so its sender is the responsible member who enabled it.
   */
  | "autoreply"
  | "phone"
  | "history"
  | "other";

export type PlatformWhatsAppChatMessage = Readonly<{
  id: string;
  direction: PlatformMessageDirection;
  bodyText: string;
  createdAt: string;
  media: readonly PlatformMessageMedia[];
  wahaAckName: PlatformMessageWahaAckName | null;
  origin: PlatformWhatsAppMessageOrigin;
  senderName: string | null;
  senderMembershipId: string | null;
}>;

export type PlatformWhatsAppAttemptStatus =
  | "queued"
  | "prepared"
  | "unknown"
  | "rejected";

export type PlatformWhatsAppReadbackOutcome =
  | "message_confirmed"
  | "message_not_found"
  | "delivery_refreshed";

export type PlatformWhatsAppChatAttempt = Readonly<{
  /**
   * `ai_autosend` — a send of the night autoresponder (P4). The key is present
   * only on its rows; a manual row keeps the 266 shape and reads as `manual`.
   */
  kind: "manual" | "ai_autosend";
  attemptId: string | null;
  workItemId: string;
  requestId: string | null;
  status: PlatformWhatsAppAttemptStatus;
  reconciliationRequired: boolean;
  finalText: string;
  authorizedByMembershipId: string;
  authorizedByName: string;
  authorizedAt: string;
  claimedAt: string | null;
  failureCode: string | null;
  latestReconciliationOutcome: PlatformWhatsAppReadbackOutcome | null;
  lastReconciledAt: string | null;
  /** The customer message this send answers (its author may retry it with the same request id). */
  sourceMessageId: string;
  /**
   * A readback found nothing at least five minutes after the send finished
   * (migration 266): only then does the server accept the same text again.
   */
  readbackSettled: boolean;
}>;

export type PlatformWhatsAppChatState = Readonly<{
  latestInboundMessageId: string | null;
  latestInboundAt: string | null;
  newestMessageId: string | null;
  newestMessageAt: string | null;
  attempts: readonly PlatformWhatsAppChatAttempt[];
}>;

export type PlatformWhatsAppThread = Readonly<{
  conversation: PlatformConversationSummary;
  messages: readonly PlatformWhatsAppChatMessage[];
  nextMessageCursor: PlatformConversationCursor | null;
}>;

const WHATSAPP_MESSAGE_KEYS = Object.freeze([
  "message_id",
  "direction",
  "body_text",
  "created_at",
  "media",
  "waha_ack_name",
  "waha_ack_observed_at",
  "origin",
  "sender_name",
  "sender_membership_id",
]);
const WHATSAPP_ORIGINS: readonly PlatformWhatsAppMessageOrigin[] = Object.freeze([
  "client", "crm", "autoreply", "phone", "history", "other",
]);
const WHATSAPP_STATE_KEYS = Object.freeze([
  "latest_inbound_message_id",
  "latest_inbound_at",
  "newest_message_id",
  "newest_message_at",
  "attempts",
]);
const WHATSAPP_ATTEMPT_KEYS = Object.freeze([
  "attempt_id",
  "work_item_id",
  "request_id",
  "status",
  "reconciliation_required",
  "final_text",
  "authorized_by_membership_id",
  "authorized_by_name",
  "authorized_at",
  "claimed_at",
  "failure_code",
  "latest_reconciliation_outcome",
  "last_reconciled_at",
  "source_message_id",
  "readback_settled",
]);
const WHATSAPP_ATTEMPT_KEYS_WITH_KIND = Object.freeze([...WHATSAPP_ATTEMPT_KEYS, "kind"]);
const SAFE_FAILURE_CODE_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

function optionalUuidField(value: unknown): string | null | undefined {
  if (value === null) return null;
  return parsePlatformRouteUuid(value) ?? undefined;
}

function optionalTimestampField(value: unknown): string | null | undefined {
  if (value === null) return null;
  return parseTimestamp(value) ?? undefined;
}

/** One row of `staff_whatsapp_message_page` (266); exported for unit tests. */
export function normalizePlatformWhatsAppChatMessage(
  value: unknown,
): PlatformWhatsAppChatMessage {
  if (!isRecord(value) || !hasExactKeys(value, WHATSAPP_MESSAGE_KEYS)) {
    return invalidShape();
  }
  const id = parsePlatformRouteUuid(value.message_id);
  const bodyText = parseRequiredText(value.body_text);
  const createdAt = parseTimestamp(value.created_at);
  const media = parseMessageMedia(value.media);
  const ack = parseWahaAck(value.direction, value.waha_ack_name, value.waha_ack_observed_at);
  const origin = WHATSAPP_ORIGINS.find((candidate) => candidate === value.origin) ?? null;
  const senderName = value.sender_name === null ? null : parseRequiredText(value.sender_name);
  const senderMembershipId = optionalUuidField(value.sender_membership_id);
  if (
    id === null ||
    (value.direction !== "inbound" && value.direction !== "outbound") ||
    bodyText === null ||
    createdAt === null ||
    media === null ||
    ack === null ||
    origin === null ||
    (value.sender_name !== null && senderName === null) ||
    senderMembershipId === undefined ||
    // A customer message is never a CRM or phone message, and only a CRM
    // message (a member's or the autoresponder's on their behalf) names its author.
    (value.direction === "inbound" && origin !== "client" && origin !== "history") ||
    (value.direction === "outbound" && origin === "client") ||
    ((origin === "crm" || origin === "autoreply") !== (senderMembershipId !== null)) ||
    (origin !== "crm" && origin !== "autoreply" && senderName !== null)
  ) {
    return invalidShape();
  }
  return Object.freeze({
    id,
    direction: value.direction,
    bodyText,
    createdAt,
    media,
    wahaAckName: ack.name,
    origin,
    senderName,
    senderMembershipId,
  });
}

function normalizePlatformWhatsAppChatAttempt(
  value: unknown,
): PlatformWhatsAppChatAttempt {
  // P4: only an autoresponder row carries `kind` (the 266 shape is unchanged
  // for manual sends, so the running reader keeps parsing them).
  const kinded = isRecord(value) && Object.hasOwn(value, "kind");
  if (
    !isRecord(value) ||
    !hasExactKeys(value, kinded ? WHATSAPP_ATTEMPT_KEYS_WITH_KIND : WHATSAPP_ATTEMPT_KEYS) ||
    (kinded && value.kind !== "ai_autosend" && value.kind !== "manual")
  ) {
    return invalidShape();
  }
  const kind = kinded && value.kind === "ai_autosend" ? "ai_autosend" : "manual";
  const attemptId = optionalUuidField(value.attempt_id);
  const workItemId = parsePlatformRouteUuid(value.work_item_id);
  const requestId = optionalUuidField(value.request_id);
  const status = value.status === "queued" || value.status === "prepared"
    || value.status === "unknown" || value.status === "rejected"
    ? value.status
    : null;
  const finalText = parseRequiredText(value.final_text);
  const authorizedByMembershipId = parsePlatformRouteUuid(value.authorized_by_membership_id);
  const authorizedByName = parseRequiredText(value.authorized_by_name);
  const authorizedAt = parseTimestamp(value.authorized_at);
  const claimedAt = optionalTimestampField(value.claimed_at);
  const failureCode = value.failure_code === null
    ? null
    : typeof value.failure_code === "string" && SAFE_FAILURE_CODE_PATTERN.test(value.failure_code)
      ? value.failure_code
      : undefined;
  const outcome = value.latest_reconciliation_outcome === null
    ? null
    : value.latest_reconciliation_outcome === "message_confirmed"
      || value.latest_reconciliation_outcome === "message_not_found"
      || value.latest_reconciliation_outcome === "delivery_refreshed"
      ? value.latest_reconciliation_outcome
      : undefined;
  const lastReconciledAt = optionalTimestampField(value.last_reconciled_at);
  const sourceMessageId = parsePlatformRouteUuid(value.source_message_id);
  if (
    attemptId === undefined ||
    workItemId === null ||
    requestId === undefined ||
    status === null ||
    typeof value.reconciliation_required !== "boolean" ||
    finalText === null ||
    authorizedByMembershipId === null ||
    authorizedByName === null ||
    authorizedAt === null ||
    claimedAt === undefined ||
    (attemptId === null) !== (claimedAt === null) ||
    failureCode === undefined ||
    outcome === undefined ||
    lastReconciledAt === undefined ||
    (status === "queued") !== (attemptId === null) ||
    (value.reconciliation_required && status !== "unknown") ||
    sourceMessageId === null ||
    typeof value.readback_settled !== "boolean" ||
    // Only an unknown attempt that a readback found nothing for is settled.
    (value.readback_settled && (status !== "unknown" || outcome === null))
  ) {
    return invalidShape();
  }
  return Object.freeze({
    kind,
    attemptId,
    workItemId,
    requestId,
    status,
    reconciliationRequired: value.reconciliation_required,
    finalText,
    authorizedByMembershipId,
    authorizedByName,
    authorizedAt,
    claimedAt,
    failureCode,
    latestReconciliationOutcome: outcome,
    lastReconciledAt,
    sourceMessageId,
    readbackSettled: value.readback_settled,
  });
}

/** The one row of `staff_whatsapp_chat_state` (266); exported for unit tests. */
export function normalizePlatformWhatsAppChatState(
  value: unknown,
): PlatformWhatsAppChatState {
  if (!isRecord(value) || !hasExactKeys(value, WHATSAPP_STATE_KEYS)) {
    return invalidShape();
  }
  const latestInboundMessageId = optionalUuidField(value.latest_inbound_message_id);
  const latestInboundAt = optionalTimestampField(value.latest_inbound_at);
  const newestMessageId = optionalUuidField(value.newest_message_id);
  const newestMessageAt = optionalTimestampField(value.newest_message_at);
  if (
    latestInboundMessageId === undefined ||
    latestInboundAt === undefined ||
    newestMessageId === undefined ||
    newestMessageAt === undefined ||
    (latestInboundMessageId === null) !== (latestInboundAt === null) ||
    (newestMessageId === null) !== (newestMessageAt === null) ||
    (latestInboundMessageId !== null && newestMessageId === null) ||
    !Array.isArray(value.attempts) ||
    value.attempts.length > 50
  ) {
    return invalidShape();
  }
  const seen = new Set<string>();
  const attempts = value.attempts.map((entry) => {
    const attempt = normalizePlatformWhatsAppChatAttempt(entry);
    if (seen.has(attempt.workItemId)) return invalidShape();
    seen.add(attempt.workItemId);
    return attempt;
  });
  return Object.freeze({
    latestInboundMessageId,
    latestInboundAt,
    newestMessageId,
    newestMessageAt,
    attempts: Object.freeze(attempts),
  });
}

async function readWhatsAppMessagePage(
  client: PlatformCommunicationsRpcClient,
  organizationId: string,
  conversationId: string,
  options: PlatformMessagePageOptions | undefined,
): Promise<Pick<PlatformWhatsAppThread, "messages" | "nextMessageCursor">> {
  const pageSize = normalizePageSize(options?.pageSize, 50);
  const cursor = options?.cursor ?? null;
  const response = await client.schema("platform").rpc(
    "staff_whatsapp_message_page",
    compactGetRpcArgs({
      p_organization_id: organizationId,
      p_conversation_id: conversationId,
      p_limit: pageSize + 1,
      p_before_created_at: cursor?.sortAt ?? null,
      p_before_message_id: cursor?.id ?? null,
    }),
    { get: true },
  );
  if (response.error || !Array.isArray(response.data)) return invalidShape();
  const seen = new Set<string>();
  const newestFirst = response.data.map((row) => {
    const message = normalizePlatformWhatsAppChatMessage(row);
    if (seen.has(message.id)) return invalidShape();
    seen.add(message.id);
    return message;
  });
  const page = newestFirst.slice(0, pageSize);
  const oldest = page.at(-1);
  return {
    // Newest-first keyset page; the chat renders oldest-first.
    messages: Object.freeze([...page].reverse()),
    nextMessageCursor: newestFirst.length > pageSize && oldest
      ? Object.freeze({ sortAt: oldest.createdAt, id: oldest.id })
      : null,
  };
}

/**
 * The selected chat: its queue row (the same snapshot as the v1 reader) and
 * the newest — or, with a cursor, an older — page of the v2 transcript.
 * null when the conversation is not readable (indistinguishable from absent).
 */
export async function getPlatformWhatsAppThread(
  actor: PlatformActor,
  id: string,
  options?: PlatformMessagePageOptions,
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<PlatformWhatsAppThread | null> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const conversationId = parsePlatformRouteUuid(id);
    if (conversationId === null) return null;
    const client = await getPlatformClient(dependencies.client);
    const summaryResponse = await client.schema("platform").rpc(
      "staff_communication_snapshot",
      { p_organization_id: organizationId, p_conversation_id: conversationId },
      { get: true },
    );
    if (
      summaryResponse.error ||
      !Array.isArray(summaryResponse.data) ||
      summaryResponse.data.length > 1
    ) {
      return invalidShape();
    }
    const conversation = normalizeConversationRows(summaryResponse.data)[0] ?? null;
    if (conversation === null) return null;
    const page = await readWhatsAppMessagePage(client, organizationId, conversationId, options);
    return Object.freeze({ conversation, ...page });
  } catch (error) {
    return failClosed(error);
  }
}

export async function getPlatformWhatsAppChatState(
  actor: PlatformActor,
  id: string,
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<PlatformWhatsAppChatState> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const conversationId = parsePlatformRouteUuid(id);
    if (conversationId === null) return invalidShape();
    const client = await getPlatformClient(dependencies.client);
    const response = await client.schema("platform").rpc(
      "staff_whatsapp_chat_state",
      { p_organization_id: organizationId, p_conversation_id: conversationId, p_limit: 50 },
      { get: true },
    );
    if (response.error || !Array.isArray(response.data) || response.data.length !== 1) {
      return invalidShape();
    }
    return normalizePlatformWhatsAppChatState(response.data[0]);
  } catch (error) {
    return failClosed(error);
  }
}

/**
 * Имя и номер WhatsApp-чата (миграция 278, просьба владельца 07.10.2026):
 * имя — набранное сотрудником или имя из профиля WhatsApp (null — имени нет,
 * экран пишет «WhatsApp»), номер — код страны и последние шесть цифр,
 * замаскированные в базе («+996 ••• 12 46 64»); с миграции 416 — полный номер
 * («+996 555 12 46 64») каждому, кто читает чат (в 415 — только тому, кому можно читать клиента чата). Строка есть только у чата,
 * которого тема — заглушка цепочки WAHA, и только с известным номером.
 */
export type PlatformWhatsAppContact = Readonly<{
  conversationId: string;
  name: string | null;
  /** Номер; у чата Instagram — «@ник» (472). */
  phone: string;
}>;

const WHATSAPP_CONTACT_KEYS = Object.freeze(["conversation_id", "contact_name", "contact_phone"]);
const WHATSAPP_CONTACT_LIMIT = 60;

function whatsAppContactRowId(value: unknown): string | null {
  if (!isRecord(value) || !hasExactKeys(value, WHATSAPP_CONTACT_KEYS)) return null;
  return parsePlatformRouteUuid(value.conversation_id);
}

/** «@ник» вместо номера у чата Instagram (миграция 472). */
const INSTAGRAM_HANDLE_PATTERN = /^@[a-z0-9._-]{1,100}$/u;

/** Строка 278 или null, если её имя или номер не годятся для экрана. */
function parseWhatsAppContact(value: unknown): PlatformWhatsAppContact | null {
  const conversationId = whatsAppContactRowId(value);
  if (conversationId === null || !isRecord(value)) return null;
  const name = value.contact_name === null ? null : parseRequiredText(value.contact_name);
  const phone = typeof value.contact_phone === "string"
    && (isDisplayPhone(value.contact_phone) || INSTAGRAM_HANDLE_PATTERN.test(value.contact_phone))
    ? value.contact_phone
    : null;
  if ((value.contact_name !== null && (name === null || name.length > 500)) || phone === null) return null;
  // Имя из одних невидимых знаков — это «имени нет»: иначе вместо номера на экране пустая строка.
  return Object.freeze({ conversationId, name: name !== null && hasVisibleText(name) ? name.trim() : null, phone });
}

export function normalizePlatformWhatsAppContact(value: unknown): PlatformWhatsAppContact {
  return parseWhatsAppContact(value) ?? invalidShape();
}

/**
 * Имена и номера WhatsApp-чатов, которые сотрудник читает полностью (до 60
 * за раз). Чужой, неизвестный или не-WhatsApp чат строки не получает.
 */
export async function getPlatformWhatsAppContacts(
  actor: PlatformActor,
  ids: readonly string[],
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<ReadonlyMap<string, PlatformWhatsAppContact>> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const requested = [...new Set(ids.map((id) => parsePlatformRouteUuid(id)))];
    if (requested.some((id) => id === null) || requested.length > WHATSAPP_CONTACT_LIMIT) return invalidShape();
    if (requested.length === 0) return new Map();
    const client = await getPlatformClient(dependencies.client);
    const response = await client.schema("platform").rpc(
      "staff_whatsapp_contacts",
      { p_organization_id: organizationId, p_conversation_ids: requested },
      { get: true },
    );
    if (response.error || !Array.isArray(response.data)) return invalidShape();
    const seen = new Set<string>();
    const contacts = new Map<string, PlatformWhatsAppContact>();
    for (const row of response.data) {
      // Чужой, лишний или повторный чат — нарушение договора: отказ целиком.
      const conversationId = whatsAppContactRowId(row);
      if (conversationId === null || !requested.includes(conversationId) || seen.has(conversationId)) return invalidShape();
      seen.add(conversationId);
      // Негодное имя или номер одной строки (например, очень длинное набранное
      // имя) гасит только её: этот чат покажет тему, остальные — имя и номер.
      const contact = parseWhatsAppContact(row);
      if (contact) contacts.set(conversationId, contact);
    }
    return contacts;
  } catch (error) {
    return failClosed(error);
  }
}

export type PlatformLastMessageMedia = "image" | "audio" | "video" | "file";

/**
 * Начало последнего сообщения чата для строки списка «WhatsApp» (миграция 438): направление, текст не длиннее 120
 * знаков (обрезан в базе, метка вложения Wazzup снята) и вид первого вложения. Тот же «последний», что у времени строки.
 */
export type PlatformConversationLastMessage = Readonly<{
  conversationId: string;
  direction: PlatformMessageDirection;
  excerpt: string | null;
  media: PlatformLastMessageMedia | null;
}>;

const LAST_MESSAGE_LIMIT = 101;
const LAST_MESSAGE_MEDIA: readonly string[] = ["image", "audio", "video", "file"];

/** Строка 438; лишние ключи ответа игнорируются (читаем терпимо), негодное значение известного ключа — null. */
function parseLastMessage(value: unknown): PlatformConversationLastMessage | null {
  if (!isRecord(value)) return null;
  const conversationId = parsePlatformRouteUuid(value.conversation_id);
  const direction = value.direction === "inbound" || value.direction === "outbound" ? value.direction : null;
  const excerpt = value.excerpt === null || value.excerpt === undefined
    ? null
    : typeof value.excerpt === "string" && value.excerpt.length <= 400 ? value.excerpt : undefined;
  const media = value.media_kind === null || value.media_kind === undefined
    ? null
    : typeof value.media_kind === "string" && LAST_MESSAGE_MEDIA.includes(value.media_kind)
      ? (value.media_kind as PlatformLastMessageMedia)
      : undefined;
  if (conversationId === null || direction === null || excerpt === undefined || media === undefined) return null;
  return Object.freeze({ conversationId, direction, excerpt, media });
}

/**
 * Начало последнего сообщения для чатов страницы списка (до 101). Чужой или неизвестный чат строки не получает.
 * Чтение информационное: вызывающий ловит сбой и рисует список без превью.
 */
export async function getPlatformConversationLastMessages(
  actor: PlatformActor,
  ids: readonly string[],
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<ReadonlyMap<string, PlatformConversationLastMessage>> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const requested = [...new Set(ids.map((id) => parsePlatformRouteUuid(id)))];
    if (requested.some((id) => id === null) || requested.length > LAST_MESSAGE_LIMIT) return invalidShape();
    if (requested.length === 0) return new Map();
    const client = await getPlatformClient(dependencies.client);
    const response = await client.schema("platform").rpc(
      "staff_communication_last_messages",
      { p_organization_id: organizationId, p_conversation_ids: requested },
      { get: true },
    );
    if (response.error || !Array.isArray(response.data)) return invalidShape();
    const rows = new Map<string, PlatformConversationLastMessage>();
    for (const raw of response.data) {
      const rowId = isRecord(raw) ? parsePlatformRouteUuid(raw.conversation_id) : null;
      // Строка не запрошенного чата — нарушение договора: отказ целиком; негодное значение гасит только свою строку.
      if (rowId === null || !requested.includes(rowId)) return invalidShape();
      const row = parseLastMessage(raw);
      if (row && !rows.has(rowId)) rows.set(rowId, row);
    }
    return rows;
  } catch (error) {
    return failClosed(error);
  }
}

const AVATAR_VERSION = /^[0-9a-f]{16}$/u;

/** Адрес фото собеседника на своём сервере (482): маршрут отдаёт его только тому, кто читает сам чат. */
export function conversationAvatarUrl(conversationId: string, version: string): string {
  return `/api/v3/inbox/conversations/${conversationId}/avatar?v=${version}`;
}

/**
 * У каких из этих чатов (до 101) есть сохранённое фото профиля и какая у него версия (482). Чужой чат и чат без копии
 * строки не получают. Чтение украшает список: вызывающий ловит сбой и рисует чат без фото.
 */
export async function getPlatformConversationAvatars(
  actor: PlatformActor,
  ids: readonly string[],
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<ReadonlyMap<string, string>> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const requested = [...new Set(ids.map((id) => parsePlatformRouteUuid(id)))];
    if (requested.some((id) => id === null) || requested.length > LAST_MESSAGE_LIMIT) return invalidShape();
    if (requested.length === 0) return new Map();
    const client = await getPlatformClient(dependencies.client);
    const response = await client.schema("platform").rpc(
      "staff_conversation_avatars_v1",
      { p_organization_id: organizationId, p_conversation_ids: requested },
      { get: true },
    );
    if (response.error || !Array.isArray(response.data)) return invalidShape();
    const versions = new Map<string, string>();
    for (const raw of response.data) {
      // Как у превью: строка не запрошенного чата — отказ целиком; негодная версия гасит только свою строку.
      if (!isRecord(raw)) return invalidShape();
      const rowId = parsePlatformRouteUuid(raw.conversation_id);
      if (rowId === null || !requested.includes(rowId)) return invalidShape();
      if (typeof raw.version === "string" && AVATAR_VERSION.test(raw.version)) versions.set(rowId, raw.version);
    }
    return versions;
  } catch (error) {
    return failClosed(error);
  }
}

/** Сколько лидов спрашивает база за один раз (509). */
const LEAD_AVATAR_BATCH = 500;

/**
 * У каких из этих лидов есть чат с сохранённым фото, который сотрудник читает целиком: лид → чат и версия копии (509).
 * Лид без такого чата строки не получает. Чтение украшает доску: вызывающий ловит сбой и рисует карточки без фото.
 */
export async function getPlatformLeadAvatars(
  actor: PlatformActor,
  leadIds: readonly string[],
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<ReadonlyMap<string, Readonly<{ conversationId: string; version: string }>>> {
  try {
    const organizationId = requireMessagingOrganization(actor);
    const requested = [...new Set(leadIds.map((id) => parsePlatformRouteUuid(id)))];
    if (requested.some((id) => id === null)) return invalidShape();
    const avatars = new Map<string, Readonly<{ conversationId: string; version: string }>>();
    if (requested.length === 0) return avatars;
    const client = await getPlatformClient(dependencies.client);
    const batches = Array.from({ length: Math.ceil(requested.length / LEAD_AVATAR_BATCH) },
      (_, index) => requested.slice(index * LEAD_AVATAR_BATCH, (index + 1) * LEAD_AVATAR_BATCH));
    const responses = await Promise.all(batches.map((batch) => client.schema("platform").rpc(
      "staff_lead_avatars_v1", { p_organization_id: organizationId, p_lead_ids: batch },
    )));
    for (const [index, response] of responses.entries()) {
      if (response.error || !Array.isArray(response.data)) return invalidShape();
      for (const raw of response.data) {
        // Строка не запрошенного лида — отказ целиком; негодный чат или версия гасят только свою строку.
        const leadId = isRecord(raw) ? parsePlatformRouteUuid(raw.lead_id) : null;
        if (leadId === null || !batches[index].includes(leadId)) return invalidShape();
        const conversationId = parsePlatformRouteUuid((raw as Record<string, unknown>).conversation_id);
        const version = (raw as Record<string, unknown>).version;
        if (conversationId !== null && typeof version === "string" && AVATAR_VERSION.test(version)) {
          avatars.set(leadId, { conversationId, version });
        }
      }
    }
    return avatars;
  } catch (error) {
    return failClosed(error);
  }
}
