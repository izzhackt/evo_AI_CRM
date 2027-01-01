import "server-only";

import { cache } from "react";

import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import {
  B2B_FEED_PAGE, parseB2bBoard, parseB2bCard, parseB2bFunnel, type B2bBoard, type B2bCard, type B2bFunnelPartner,
} from "./b2b.ts";

/**
 * «Партнёры»: администратор и руководитель отдела продаж (роль Sales Manager; миграция «platform_b2b_funnel»). Решает база;
 * здесь дешёвый отказ до неё. Ответ другой формы — `unavailable`, а не пустой экран.
 */
export type B2bRead<T> =
  | Readonly<{ status: "ready"; value: T }>
  | Readonly<{ status: "denied" | "missing" | "unavailable" }>;

type Open = () => Promise<Awaited<ReturnType<typeof createSupabaseServerClient>>>;

/**
 * Кого вообще имеет смысл спросить у базы: настоящий администратор или человек с правом `sales.register.manage` (без него
 * Sales Manager не бывает; это же право есть у продавцов, поэтому оно только повод спросить). Просмотр роли — никогда.
 */
export function mayAskB2b(actor: ActivePlatformActor): boolean {
  return !isStaffPreview(actor) && (actor.systemRole === "admin" || staffHasPermission(actor, "sales.register.manage"));
}

/** `null` — спросить не удалось. */
async function accessOnce(actor: ActivePlatformActor, open: Open): Promise<boolean | null> {
  if (!mayAskB2b(actor)) return false;
  if (actor.systemRole === "admin") return true;
  try {
    const { data, error } = await (await open()).schema("platform").rpc("b2b_access_v1", { p_organization_id: actor.organizationId });
    return error ? null : data === true;
  } catch {
    return null;
  }
}
const accessPerRequest = cache(accessOnce);

/**
 * Открыты ли смотрящему «Партнёры»: пункт меню, кнопки и чтение для воронки. Ошибка — «нет». Память только на один запрос:
 * меню в layout и сама страница спрашивают базу один раз.
 */
export async function readB2bAccess(actor: ActivePlatformActor, open: Open = createSupabaseServerClient): Promise<boolean> {
  return (await accessPerRequest(actor, open)) === true;
}

async function read<T>(
  actor: ActivePlatformActor,
  fn: "b2b_board_v1" | "b2b_partner_v1" | "b2b_funnel_v1",
  args: Readonly<Record<string, unknown>>,
  parse: (value: unknown) => T | null,
  open: Open,
): Promise<B2bRead<T>> {
  if (!mayAskB2b(actor)) return { status: "denied" };
  try {
    const { data, error } = await (await open()).schema("platform").rpc(fn, { p_organization_id: actor.organizationId, ...args });
    if (error) return { status: error.code === "42501" ? "denied" : error.code === "P0002" ? "missing" : "unavailable" };
    const value = parse(data);
    return value === null ? { status: "unavailable" } : { status: "ready", value };
  } catch {
    return { status: "unavailable" };
  }
}

export function readB2bBoard(actor: ActivePlatformActor, open: Open = createSupabaseServerClient): Promise<B2bRead<B2bBoard>> {
  return read(actor, "b2b_board_v1", {}, parseB2bBoard, open);
}

/** `letters` — сколько последних сообщений переписки нужно экрану. */
export function readB2bCard(actor: ActivePlatformActor, partnerId: string, letters: number = B2B_FEED_PAGE,
  open: Open = createSupabaseServerClient): Promise<B2bRead<B2bCard>> {
  return read(actor, "b2b_partner_v1", { p_partner_id: partnerId, p_feed_limit: letters }, parseB2bCard, open);
}

/** Партнёры для доски «Воронки продаж»: читаются только тому, кому они открыты; `null` — не ему. */
export async function readB2bFunnel(actor: ActivePlatformActor, open: Open = createSupabaseServerClient)
  : Promise<B2bRead<readonly B2bFunnelPartner[]> | null> {
  const access = await accessPerRequest(actor, open);
  if (access === false) return null;
  const funnel = await read(actor, "b2b_funnel_v1", {}, parseB2bFunnel, open);
  // Вопрос о доступе не прошёл — партнёров покажет только ответ самой базы; без него неизвестно, положены ли они смотрящему.
  return access === null && funnel.status !== "ready" ? null : funnel;
}
