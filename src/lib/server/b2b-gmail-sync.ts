import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { readGmailConfig } from "../integrations/gmail/config.ts";
import {
  syncGmailMailbox, type GmailClaim, type GmailCounts, type GmailSyncStore,
} from "../integrations/gmail/sync.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";

/**
 * Один проход синхронизации ящика «Партнёров» (миграция b2b_gmail): запускает таймер на сервере
 * (deploy/b2b-gmail/) как `docker exec evo-crm-app-1 node /app/b2b-gmail-sync.mjs`. Пока ящик не настроен на сервере или не
 * подключён в CRM, проход ничего не делает и к Google не обращается. Отчёт — только постоянные слова и числа: без
 * адресов, тем и текстов писем.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export type B2bGmailSyncPass = Readonly<{ exitCode: 0 | 1; log: Readonly<Record<string, string | number>> }>;

const done = (exitCode: 0 | 1, fields: Record<string, string | number>): B2bGmailSyncPass =>
  ({ exitCode, log: { event: "b2b_gmail_sync", ...fields } });

function rpcStore(client: SupabaseClient, organizationId: string): GmailSyncStore {
  const call = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await client.schema("platform").rpc(name, { p_organization_id: organizationId, ...args });
    // Только код: текст ошибки базы может повторить данные письма.
    if (error) throw new Error(`b2b_gmail_database_${error.code}`);
    return data as Record<string, unknown>;
  };
  return {
    claim: async () => await call("b2b_gmail_sync_claim_v1", {}) as unknown as GmailClaim,
    store: async (lease, letters) =>
      await call("b2b_gmail_store_v1", { p_lease: lease, p_letters: letters }) as unknown as GmailCounts,
    finish: async (lease, result) => {
      await call("b2b_gmail_sync_finish_v1", { p_lease: lease, p_result: result });
    },
  };
}

export type B2bGmailSyncDependencies = Readonly<{
  environment: Readonly<Record<string, string | undefined>>;
  createStore(organizationId: string): GmailSyncStore;
  fetch: typeof fetch;
}>;

const defaults = (): B2bGmailSyncDependencies => ({
  environment: process.env,
  createStore: (organizationId) => rpcStore(
    createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig(process.env)), organizationId),
  fetch,
});

/** Не бросает: исход — это отчёт. */
export async function runB2bGmailSyncPass(dependencies: B2bGmailSyncDependencies = defaults()): Promise<B2bGmailSyncPass> {
  let config;
  try {
    config = readGmailConfig(dependencies.environment);
  } catch {
    return done(1, { status: "failed", reason: "bad_settings" });
  }
  if (!config) return done(0, { status: "idle", reason: "not_configured" });
  try {
    const organizationId = dependencies.environment.EVO_PLATFORM_ORGANIZATION_ID?.trim() ?? "";
    if (!UUID.test(organizationId)) return done(1, { status: "failed", reason: "backend_not_configured" });
    const report = await syncGmailMailbox({
      config, organizationId, store: dependencies.createStore(organizationId), fetch: dependencies.fetch,
    });
    const { status, reason, ...counts } = report;
    return done(status === "failed" ? 1 : 0, { status, ...(reason ? { reason } : {}), ...counts });
  } catch {
    return done(1, { status: "failed", reason: "unexpected" });
  }
}
