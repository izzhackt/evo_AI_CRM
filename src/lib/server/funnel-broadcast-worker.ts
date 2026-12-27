import "server-only";

import { randomUUID } from "node:crypto";

import {
  claimManualWhatsAppSendItem,
  parseManualWhatsAppSendAuthorization,
  type PlatformManualWhatsAppSendAuthorization,
  type PlatformProviderRpcClient,
} from "../platform-provider-workflows.ts";
import {
  getPlatformMessagingBackendConfig,
  type PlatformMessagingBackendConfig,
} from "./platform-messaging-backend-config.ts";
import {
  executePlatformManualWhatsAppSend,
  type PlatformManualSendDependencies,
} from "./platform-provider-orchestrator.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";

/**
 * One pass of the funnel broadcast (migration 481, ADR 0039; product.md «27.12 — Рассылка из воронки продаж»), run
 * once a minute by the host timer as `docker exec evo-crm-app-1 node /app/funnel-broadcast.mjs`.
 *
 * The database decides everything in `platform.funnel_broadcast_tick_v1` (the switch, the pause between messages, the hours,
 * the daily limit, who is next) and answers with one of:
 *  - `send`: one durable authorization of the ordinary manual-send path. The pass claims it, calls the provider once and
 *    records the answer, exactly like a staff reply in the chat, as a plain message. Nothing is retried: an unknown provider
 *    answer is recorded as unknown, and a send that was never claimed is offered again by a later tick;
 *  - `recover`: a claimed send whose lease ran out. The exact claim only turns it into an unknown result, it never sends;
 *  - `idle`: nothing to do, with a reason word.
 *
 * So one pass makes at most one provider call. The report is fixed words only: never a phone number, message text, client id
 * or key.
 */

const VISIBILITY_TIMEOUT_SECONDS = 120;
const WORKER_REF = "funnel-broadcast";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const FIXED_WORD_PATTERN = /^[a-z][a-z0-9_]{0,31}$/u;
const SENT_OUTCOMES = Object.freeze({ succeeded: "sent", terminal_error: "failed", unknown_result: "unknown" } as const);

export type FunnelBroadcastPassDependencies = Readonly<{
  environment: Readonly<Record<string, string | undefined>>;
  createServiceClient(config: PlatformMessagingBackendConfig): PlatformProviderRpcClient;
  /** Providers of the send; empty means the real ones. */
  send: PlatformManualSendDependencies;
  randomId(): string;
}>;

export type FunnelBroadcastPassReport = Readonly<{
  /** 1 when the pass could not finish its work; the database keeps the state either way. */
  exitCode: 0 | 1;
  /** Fixed words only, safe for the application log. */
  log: Readonly<Record<string, string>>;
}>;

export function defaultFunnelBroadcastDependencies(): FunnelBroadcastPassDependencies {
  return {
    environment: process.env,
    createServiceClient: createPlatformSupabaseServiceClient,
    send: {},
    randomId: randomUUID,
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function report(exitCode: 0 | 1, fields: Readonly<Record<string, string>>): FunnelBroadcastPassReport {
  return Object.freeze({ exitCode, log: Object.freeze({ event: "funnel_broadcast", ...fields }) });
}

const failed = (reason: "backend_not_configured" | "database" | "unexpected_answer") =>
  report(1, { status: "failed", reason });

/** Runs one pass. Never throws: the outcome is the report. */
export async function runFunnelBroadcastPass(
  dependencies: FunnelBroadcastPassDependencies = defaultFunnelBroadcastDependencies(),
): Promise<FunnelBroadcastPassReport> {
  let config: PlatformMessagingBackendConfig;
  try {
    config = getPlatformMessagingBackendConfig(dependencies.environment as NodeJS.ProcessEnv);
  } catch {
    return failed("backend_not_configured");
  }

  try {
    const client = dependencies.createServiceClient(config);
    const { data, error } = await client.schema("platform").rpc("funnel_broadcast_tick_v1", {
      p_organization_id: config.organizationId,
      p_request_id: dependencies.randomId(),
    });
    if (error || !isObject(data)) return failed("database");

    if (data.status === "idle") {
      const reason = typeof data.reason === "string" && FIXED_WORD_PATTERN.test(data.reason) ? data.reason : "unknown";
      return report(0, { status: "idle", reason });
    }
    if (data.status === "recover") {
      const workItemId = data.work_item_id;
      if (typeof workItemId !== "string" || !UUID_PATTERN.test(workItemId)) return failed("unexpected_answer");
      await settleExpiredLease(client, dependencies, config.organizationId, workItemId);
      return report(0, { status: "recover" });
    }
    if (data.status === "send") {
      let authorization: PlatformManualWhatsAppSendAuthorization;
      try {
        authorization = parseManualWhatsAppSendAuthorization(data.authorization);
      } catch {
        return failed("unexpected_answer");
      }
      if (authorization.organizationId !== config.organizationId) return failed("unexpected_answer");
      return await sendOnce(client, dependencies, authorization);
    }
    return failed("unexpected_answer");
  } catch {
    return failed("database");
  }
}

async function sendOnce(
  client: PlatformProviderRpcClient,
  dependencies: FunnelBroadcastPassDependencies,
  authorization: PlatformManualWhatsAppSendAuthorization,
): Promise<FunnelBroadcastPassReport> {
  try {
    const execution = await executePlatformManualWhatsAppSend(
      client,
      {
        authorization,
        visibilityTimeoutSeconds: VISIBILITY_TIMEOUT_SECONDS,
        workerRef: WORKER_REF,
        claimRequestId: dependencies.randomId(),
        completionRequestId: dependencies.randomId(),
      },
      dependencies.send,
      { quoteSource: false },
    );
    const outcome = execution.status === "not_claimed" ? "not_claimed" : SENT_OUTCOMES[execution.result.outcome];
    return report(0, { status: "send", outcome });
  } catch {
    // Either the claim was refused (nothing was sent, the item stays queued) or the result was not recorded (the item
    // stays claimed and is later settled as unknown). No retry here: a later tick decides from the durable item.
    return report(1, { status: "send", outcome: "incomplete" });
  }
}

/** The claim of an expired lease only records «итог неизвестен» (migrations 097/101); the provider is never called. */
async function settleExpiredLease(
  client: PlatformProviderRpcClient,
  dependencies: FunnelBroadcastPassDependencies,
  organizationId: string,
  workItemId: string,
): Promise<void> {
  try {
    await claimManualWhatsAppSendItem(client, {
      organizationId,
      workItemId,
      visibilityTimeoutSeconds: VISIBILITY_TIMEOUT_SECONDS,
      workerRef: WORKER_REF,
      requestId: dependencies.randomId(),
    });
  } catch {
    // The settled answer is not a claimed item, so the parser refuses it; the change is already durable and the next
    // tick reads it from the work item.
  }
}
