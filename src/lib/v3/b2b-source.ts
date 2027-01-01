import "server-only";

import { isStaffPreview } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { B2B_FEED_PAGE, parseB2bBoard, parseB2bCard, type B2bBoard, type B2bCard } from "./b2b.ts";

/**
 * «Партнёры»: чтение только настоящему системному администратору (дешёвый отказ до базы; настоящую проверку делают
 * функции базы). Ответ другой формы — `unavailable`, а не пустой экран.
 */
export type B2bRead<T> =
  | Readonly<{ status: "ready"; value: T }>
  | Readonly<{ status: "denied" | "missing" | "unavailable" }>;

type Open = () => Promise<Awaited<ReturnType<typeof createSupabaseServerClient>>>;

async function read<T>(
  actor: ActivePlatformActor,
  fn: "b2b_board_v1" | "b2b_partner_v1",
  args: Readonly<Record<string, unknown>>,
  parse: (value: unknown) => T | null,
  open: Open,
): Promise<B2bRead<T>> {
  if (actor.systemRole !== "admin" || isStaffPreview(actor)) return { status: "denied" };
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
