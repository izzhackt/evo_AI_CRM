import "server-only";

import type { ActivePlatformActor, PlatformActorResult } from "../platform-auth.ts";
import { parsePlatformRouteUuid } from "../platform-communications.ts";
import { readReleaseMetadata } from "../release-metadata.ts";
import { readPhoneStateBody, readRecentCalls, type PhoneState, type RecentCall } from "../v3/phone.ts";
import { canUsePhone } from "../v3/phone-access.ts";
import { failure, json, sameOrigin } from "./ai-agent-route-handlers.ts";

/**
 * Телефон сотрудника (миграция telephony_call_panel): `GET /api/v3/telephony/phone` — что происходит сейчас (опрос раз в
 * несколько секунд), `GET /api/v3/telephony/calls` — последние звонки, `POST /api/v3/telephony/calls/[callId]/link` —
 * привязать звонок к лиду, созданному по нему. Каждый делает один вызов базы под сессией сотрудника; чьи звонки видны, чьё
 * имя можно назвать и с кем связать звонок, решает база. «Смотреть как» и просмотр роли телефона не имеют.
 */
type Refusal = "anonymous" | "forbidden" | "off" | "not_found" | "unavailable";
type Outcome<T> = Readonly<{ status: "ok"; value: T }> | Readonly<{ status: Refusal }>;
type RpcError = Readonly<{ code?: string }>;

export type TelephonyPhoneDependencies = Readonly<{
  resolve(): Promise<PlatformActorResult>;
  state(actor: ActivePlatformActor): Promise<Outcome<PhoneState | null>>;
  calls(actor: ActivePlatformActor): Promise<Outcome<readonly RecentCall[]>>;
  link(actor: ActivePlatformActor, callId: string): Promise<Outcome<string>>;
  release(): string | null;
}>;

export function phoneRefusal(error: RpcError): Readonly<{ status: Refusal }> {
  if (error.code === "42501") return { status: "forbidden" };
  if (error.code === "55000") return { status: "off" };
  if (error.code === "P0002") return { status: "not_found" };
  if (error.code === "PGRST301" || error.code === "PGRST302") return { status: "anonymous" };
  return { status: "unavailable" };
}

async function rpc(name: string, args: Record<string, unknown>, get: boolean) {
  const { createSupabaseServerClient } = await import("../supabase/server.ts");
  return (await createSupabaseServerClient()).schema("platform").rpc(name, args, { get });
}

const defaultDependencies: TelephonyPhoneDependencies = {
  async resolve() {
    const { resolvePlatformActor } = await import("../platform-auth.ts");
    return resolvePlatformActor();
  },
  async state(actor) {
    const { data, error } = await rpc("telephony_phone_state_v1", { p_organization_id: actor.organizationId }, true);
    return error ? phoneRefusal(error) : { status: "ok", value: readPhoneStateBody(data) };
  },
  async calls(actor) {
    const { data, error } = await rpc("telephony_my_calls_v1", { p_organization_id: actor.organizationId, p_limit: 30 }, true);
    if (error) return phoneRefusal(error);
    const value = readRecentCalls(data);
    return value ? { status: "ok", value } : { status: "unavailable" };
  },
  async link(actor, callId) {
    const { data, error } = await rpc("telephony_link_call_v1", { p_organization_id: actor.organizationId, p_call_id: callId }, false);
    if (error) return phoneRefusal(error);
    const status = (data as { status?: unknown } | null)?.status;
    return typeof status === "string" ? { status: "ok", value: status } : { status: "unavailable" };
  },
  release() {
    const metadata = readReleaseMetadata();
    return metadata.status === "available" ? metadata.revision : null;
  },
};

const REFUSALS: Readonly<Record<Refusal, readonly [number, string]>> = {
  anonymous: [401, "authentication_required"],
  forbidden: [403, "forbidden"],
  off: [409, "telephony_off"],
  not_found: [404, "not_found"],
  unavailable: [503, "unavailable"],
};

function refuse(status: Refusal): Response {
  return failure(...REFUSALS[status]);
}

/** Сессия и право; `respond` вызывается только для сотрудника с телефоном. */
async function withActor(
  dependencies: TelephonyPhoneDependencies, request: Request, respond: (actor: ActivePlatformActor) => Promise<Response>,
): Promise<Response> {
  try {
    if (new URL(request.url).search !== "") return failure(400, "invalid_request");
    const result = await dependencies.resolve();
    if (result.status === "anonymous") return refuse("anonymous");
    if (result.status === "invalid") return refuse("unavailable");
    if (!canUsePhone(result.actor)) return refuse("forbidden");
    return await respond(result.actor);
  } catch {
    return refuse("unavailable");
  }
}

export function createPhoneStateHandler(dependencies: TelephonyPhoneDependencies = defaultDependencies) {
  return async (request: Request): Promise<Response> => withActor(dependencies, request, async (actor) => {
    const outcome = await dependencies.state(actor);
    if (outcome.status !== "ok") return refuse(outcome.status);
    // `phone: null` — телефон выключен: вкладка перестаёт спрашивать.
    return json(200, { release: dependencies.release(), now: new Date().toISOString(), phone: outcome.value === null ? null : { enabled: true, ...outcome.value } });
  });
}

export function createPhoneCallsHandler(dependencies: TelephonyPhoneDependencies = defaultDependencies) {
  return async (request: Request): Promise<Response> => withActor(dependencies, request, async (actor) => {
    const outcome = await dependencies.calls(actor);
    return outcome.status === "ok" ? json(200, { calls: outcome.value }) : refuse(outcome.status);
  });
}

type CallContext = Readonly<{ params: Promise<Readonly<{ callId: string }>> }>;

export function createPhoneLinkHandler(dependencies: TelephonyPhoneDependencies = defaultDependencies) {
  return async (request: Request, context: CallContext): Promise<Response> => {
    if (!sameOrigin(request)) return failure(403, "forbidden");
    return withActor(dependencies, request, async (actor) => {
      const callId = parsePlatformRouteUuid((await context.params).callId);
      if (!callId) return failure(400, "invalid_request");
      const outcome = await dependencies.link(actor, callId);
      return outcome.status === "ok" ? json(200, { status: outcome.value }) : refuse(outcome.status);
    });
  };
}
