"use server";

/**
 * Рассылка из «Воронки продаж» (миграция 481; product.md «27.12»): состояние, кому можно, запуск, пауза/продолжить/стоп и
 * выключатель. Только настоящий администратор и не в просмотре роли («Preview never writes»); база проверяет Admin ещё раз.
 * Ввод проверяется строго, ответ базы читается разборщиками договора, наружу уходят только постоянные коды: тексты базы
 * остаются на сервере.
 */
import { randomUUID } from "node:crypto";

import { isStaffPreview } from "./platform-access";
import { requirePlatformStaffActor } from "./platform-guards";
import { parsePlatformSalesUuid } from "./platform-sales";
import { createSupabaseServerClient } from "./supabase/server";
import {
  FUNNEL_BROADCAST_CONTROLS,
  FUNNEL_BROADCAST_MAX_LEADS,
  FUNNEL_BROADCAST_STATUSES,
  normalizeFunnelBroadcastText,
  parseFunnelBroadcastCreated,
  parseFunnelBroadcastEligibility,
  parseFunnelBroadcastState,
  type FunnelBroadcastControl,
  type FunnelBroadcastCreated,
  type FunnelBroadcastCreateInput,
  type FunnelBroadcastErrorCode,
  type FunnelBroadcastResult,
  type FunnelBroadcastState,
} from "./v3/funnel-broadcast-contract";

const DATABASE_TOKEN = /\bfunnel_broadcast_(disabled|sender_offline|busy|no_recipients|invalid)\b/u;

type Row = Record<string, unknown>;

function refuse(code: FunnelBroadcastErrorCode) {
  return { ok: false, code } as const;
}

function databaseErrorCode(error: Readonly<{ code?: unknown; message?: unknown }>): FunnelBroadcastErrorCode {
  if (error.code === "42501") return "forbidden";
  const token = DATABASE_TOKEN.exec(String(error.message ?? ""))?.[1] as FunnelBroadcastErrorCode | undefined;
  return token ?? "unavailable";
}

/** Один вызов базы: права → разобранный ввод (`null` — отклонён) → RPC → разбор ответа (`null` — ответ не тот). */
async function callDatabase<T>(
  functionName: string,
  args: Readonly<Row> | null,
  parse: (data: unknown) => T | null,
): Promise<FunnelBroadcastResult<T>> {
  const actor = await requirePlatformStaffActor();
  if (actor.systemRole !== "admin" || isStaffPreview(actor)) return refuse("forbidden");
  if (args === null) return refuse("invalid");
  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc(functionName, {
      p_organization_id: actor.organizationId,
      ...args,
    });
    if (error) return refuse(databaseErrorCode(error));
    const value = parse(data);
    return value === null ? refuse("unavailable") : { ok: true, value };
  } catch {
    return refuse("unavailable");
  }
}

/** Для действий без значения в ответе. */
function withoutValue<T>(result: FunnelBroadcastResult<T>): FunnelBroadcastResult<null> {
  return result.ok ? { ok: true, value: null } : result;
}

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Ровно эти ключи: лишнее или недостающее отклоняется. */
function exactInput(input: unknown, keys: readonly string[]): Row | null {
  return isRow(input) && Object.keys(input).length === keys.length && keys.every((key) => Object.hasOwn(input, key))
    ? input
    : null;
}

function createArgs(input: unknown): Row | null {
  const fields = exactInput(input, ["leadIds", "text", "requestId"]);
  if (!fields || !Array.isArray(fields.leadIds)) return null;
  if (fields.leadIds.length === 0 || fields.leadIds.length > FUNNEL_BROADCAST_MAX_LEADS) return null;
  const leadIds = fields.leadIds.map(parsePlatformSalesUuid);
  const text = normalizeFunnelBroadcastText(fields.text);
  const requestId = parsePlatformSalesUuid(fields.requestId);
  if (leadIds.includes(null) || new Set(leadIds).size !== leadIds.length || text === null || requestId === null) return null;
  return { p_lead_ids: leadIds, p_text: text, p_request_id: requestId };
}

function controlArgs(input: unknown): Row | null {
  const fields = exactInput(input, ["broadcastId", "action"]);
  const broadcastId = fields && parsePlatformSalesUuid(fields.broadcastId);
  const action = fields && FUNNEL_BROADCAST_CONTROLS.find((value) => value === fields.action);
  return broadcastId && action ? { p_broadcast_id: broadcastId, p_action: action, p_request_id: randomUUID() } : null;
}

export async function readFunnelBroadcastStateAction(): Promise<FunnelBroadcastResult<FunnelBroadcastState>> {
  return callDatabase("funnel_broadcast_state_v1", {}, parseFunnelBroadcastState);
}

export async function readFunnelBroadcastEligibilityAction(): Promise<FunnelBroadcastResult<{ leadIds: string[] }>> {
  return callDatabase("funnel_broadcast_eligible_leads_v1", {}, (data) => {
    const leadIds = parseFunnelBroadcastEligibility(data);
    return leadIds === null ? null : { leadIds };
  });
}

export async function createFunnelBroadcastAction(
  input: FunnelBroadcastCreateInput,
): Promise<FunnelBroadcastResult<FunnelBroadcastCreated>> {
  return callDatabase("funnel_broadcast_create_v1", createArgs(input), parseFunnelBroadcastCreated);
}

export async function controlFunnelBroadcastAction(
  input: Readonly<{ broadcastId: string; action: FunnelBroadcastControl }>,
): Promise<FunnelBroadcastResult<null>> {
  // Переход, который не подходит по состоянию, база не выполняет и отвечает текущим статусом: это тоже успех.
  return withoutValue(await callDatabase("funnel_broadcast_control_v1", controlArgs(input), (data) =>
    isRow(data) && FUNNEL_BROADCAST_STATUSES.some((status) => status === data.status) ? data : null));
}

export async function setFunnelBroadcastEnabledAction(
  input: Readonly<{ enabled: boolean }>,
): Promise<FunnelBroadcastResult<null>> {
  const fields = exactInput(input, ["enabled"]);
  const enabled = fields && typeof fields.enabled === "boolean" ? fields.enabled : null;
  const args = enabled === null ? null : { p_enabled: enabled, p_request_id: randomUUID() };
  return withoutValue(await callDatabase("funnel_broadcast_switch_v1", args, (data) =>
    isRow(data) && data.enabled === enabled ? data : null));
}
