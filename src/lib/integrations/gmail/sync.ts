// Один проход синхронизации ящика (план §6.2.3): первая загрузка по адресам партнёров, затем по historyId; новые
// адреса догружаются; устаревшая история — полная загрузка заново (повторы отсеивает база). Письмо без адреса партнёра
// в заголовках не скачивается целиком и никуда не передаётся. Работа одного прохода ограничена, остальное — следующим.
import { createGmailApi, type GmailApi, type GmailRef } from "./api.ts";
import type { GmailConfig } from "./config.ts";
import { GmailError } from "./errors.ts";
import { gmailLetter, messageAddresses, type GmailLetter } from "./mime.ts";
import { refreshGmailAccessToken } from "./oauth.ts";
import { gmailTokenContext, openGmailToken } from "./token.ts";

type Load = Readonly<{ addresses: readonly string[]; offset: number; pageToken: string | null; startHistoryId: string | null }>;
/** Незавершённая работа: догрузка по адресам и/или хвост истории. */
export type GmailPending = Readonly<{ load?: Load; history?: boolean }>;

export type GmailClaim = Readonly<
  | { status: "not_connected" | "reconnect" | "busy" }
  | {
    status: "claimed"; lease: string; tokenCiphertext: string; historyId: string | null;
    syncedAddresses: readonly string[]; pendingLoad: GmailPending | null; addresses: readonly string[];
  }
>;

export type GmailCounts = Readonly<{ stored: number; linked: number; skipped: number; refused: number }>;

export type GmailSyncResult = Readonly<{
  ok: boolean; errorCode?: string; reconnect?: boolean; historyId?: string | null;
  syncedAddresses?: readonly string[]; pendingLoad?: GmailPending | null;
}>;

export type GmailSyncStore = Readonly<{
  claim(): Promise<GmailClaim>;
  store(lease: string, letters: readonly GmailLetter[]): Promise<GmailCounts>;
  finish(lease: string, result: GmailSyncResult): Promise<void>;
}>;

export type GmailSyncReport = Readonly<{
  status: "idle" | "done" | "partial" | "failed";
  /** Постоянное слово, без адресов и текста писем. */
  reason: string | null;
  checked: number;
} & GmailCounts>;

const SKIPPED_LABELS = ["DRAFT", "SPAM", "TRASH", "CHAT"];
const ADDRESSES_PER_QUERY = 20;
const LETTERS_PER_CALL = 50;

const searchQuery = (addresses: readonly string[]) =>
  `{${addresses.map((a) => `from:${a} to:${a} cc:${a} bcc:${a}`).join(" ")}}`;

const errorCodeOf = (error: unknown): string => {
  if (error instanceof GmailError) {
    if (error.code === "revoked") return "token_revoked";
    return error.reason === "accessNotConfigured" ? "api_disabled" : error.code;
  }
  return error instanceof Error && error.message === "gmail_token_unreadable" ? "token_unreadable" : "failed";
};

type Run = {
  api: GmailApi; allowed: ReadonlySet<string>; store: GmailSyncStore; lease: string;
  buffer: GmailLetter[]; seen: Set<string>; left: number; totals: { checked: number } & Record<keyof GmailCounts, number>;
};

const gone = (error: unknown) => error instanceof GmailError && error.code === "not_found";

/** Решает по заголовкам, партнёрское ли письмо; только такое скачивается и попадает в базу. */
async function consider(run: Run, ref: GmailRef): Promise<void> {
  if (run.seen.has(ref.id) || ref.labelIds.some((label) => SKIPPED_LABELS.includes(label))) return;
  run.seen.add(ref.id);
  run.left -= 1;
  run.totals.checked += 1;
  try {
    const head = await run.api.headers(ref.id);
    if (!messageAddresses(head).some((address) => run.allowed.has(address))) return;
    const letter = await gmailLetter(await run.api.message(ref.id), (part) => run.api.partData(ref.id, part));
    if (letter) run.buffer.push(letter);
  } catch (error) {
    if (!gone(error)) throw error;
  }
}

async function flush(run: Run): Promise<void> {
  while (run.buffer.length > 0) {
    const counts = await run.store.store(run.lease, run.buffer.splice(0, LETTERS_PER_CALL));
    for (const key of ["stored", "linked", "skipped", "refused"] as const) run.totals[key] += counts[key];
  }
}

/** Читает историю после позиции `from`: где остановились и есть ли ещё. `null` — Gmail эту историю уже не хранит. */
async function readHistory(run: Run, from: string): Promise<Readonly<{ historyId: string; behind: boolean }> | null> {
  let pageToken: string | null = null;
  try {
    for (;;) {
      const page = await run.api.history(from, pageToken);
      let last: string | null = null;
      for (const record of page.records) {
        for (const ref of record.added) await consider(run, ref);
        last = record.id;
        if (run.left <= 0) break;
      }
      await flush(run);
      if (run.left <= 0 && (last !== page.records.at(-1)?.id || page.nextPageToken !== null)) {
        return { historyId: last ?? from, behind: true };
      }
      pageToken = page.nextPageToken;
      if (pageToken === null) return { historyId: page.historyId ?? from, behind: false };
    }
  } catch (error) {
    if (!(error instanceof GmailError && error.code === "history_expired")) throw error;
    return null;
  }
}

export async function syncGmailMailbox(input: Readonly<{
  config: GmailConfig;
  organizationId: string;
  store: GmailSyncStore;
  fetch?: typeof fetch;
  /** Сколько писем посмотреть за проход (квота Gmail — 6000 единиц в минуту, письмо стоит около 40). */
  limit?: number;
}>): Promise<GmailSyncReport> {
  const fetchImpl = input.fetch ?? fetch;
  const totals = { checked: 0, stored: 0, linked: 0, skipped: 0, refused: 0 };
  const report = (status: GmailSyncReport["status"], reason: string | null = null) => ({ status, reason, ...totals });
  const claim = await input.store.claim();
  if (claim.status !== "claimed") return report("idle", claim.status);

  let historyId = claim.historyId;
  let load = claim.pendingLoad?.load;
  let behind = false;
  let synced = claim.syncedAddresses.filter((address) => claim.addresses.includes(address));
  const pending = (): GmailPending | null => load || behind ? { ...(load ? { load } : {}), ...(behind ? { history: true } : {}) } : null;
  const progress = () => ({ historyId, syncedAddresses: synced, pendingLoad: pending() });

  try {
    const refreshToken = openGmailToken(input.config.tokenKey, claim.tokenCiphertext, gmailTokenContext(input.organizationId));
    const api = createGmailApi(input.config, await refreshGmailAccessToken(input.config, refreshToken, fetchImpl), fetchImpl);
    const allowed = new Set(claim.addresses.map((address) => address.toLowerCase()));
    const run: Run = {
      api, allowed, store: input.store, lease: claim.lease, buffer: [], seen: new Set(), left: input.limit ?? 100, totals,
    };

    // Без адресов партнёров искать нечего: запоминаем позицию, новые адреса догрузятся позже.
    if (allowed.size === 0) {
      const { historyId: now } = await api.profile();
      await input.store.finish(claim.lease, { ok: true, historyId: now, syncedAddresses: [], pendingLoad: null });
      return report("done", "no_addresses");
    }

    if (historyId !== null) {
      const read = await readHistory(run, historyId);
      if (read) ({ historyId, behind } = read);
      else { historyId = null; load = undefined; }
    }

    // Полная загрузка, пока позиции нет; иначе догрузка по новым адресам партнёров.
    if (historyId === null && !load?.startHistoryId) {
      load = { addresses: [...allowed].sort(), offset: 0, pageToken: null, startHistoryId: (await api.profile()).historyId };
    } else if (!load) {
      const missing = [...allowed].filter((address) => !synced.includes(address)).sort();
      if (missing.length > 0) load = { addresses: missing, offset: 0, pageToken: null, startHistoryId: null };
    }
    let loadedFrom: string | null = null;
    while (load && run.left > 0) {
      const batch = load.addresses.slice(load.offset, load.offset + ADDRESSES_PER_QUERY).filter((address) => allowed.has(address));
      const page = batch.length > 0 ? await api.search(searchQuery(batch), load.pageToken) : { messages: [], nextPageToken: null };
      for (const ref of page.messages) await consider(run, ref);
      await flush(run);
      load = page.nextPageToken
        ? { ...load, pageToken: page.nextPageToken }
        : { ...load, offset: load.offset + ADDRESSES_PER_QUERY, pageToken: null };
      if (load.offset >= load.addresses.length && load.pageToken === null) {
        if (load.startHistoryId) historyId = loadedFrom = load.startHistoryId;
        synced = [...new Set([...(load.startHistoryId ? [] : synced), ...load.addresses.filter((a) => allowed.has(a))])];
        load = undefined;
      }
    }

    // Письма, пришедшие и отправленные, пока шла полная загрузка, есть только в истории после её начала. Пока она не
    // прочитана, проход не окончен: иначе база сочла бы неясную отправку несостоявшейся и письмо ушло бы дважды.
    if (loadedFrom !== null) {
      const read = run.left > 0 ? await readHistory(run, loadedFrom) : null;
      if (read) ({ historyId, behind } = read);
      else behind = true;
    }

    await input.store.finish(claim.lease, { ok: true, ...progress() });
    return report(pending() ? "partial" : "done");
  } catch (error) {
    const errorCode = errorCodeOf(error);
    const reconnect = errorCode === "token_revoked" || errorCode === "token_unreadable";
    await input.store.finish(claim.lease, { ok: false, errorCode, reconnect, ...progress() }).catch(() => undefined);
    return report("failed", errorCode);
  }
}
