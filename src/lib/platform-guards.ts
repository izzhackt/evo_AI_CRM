import { redirect } from "next/navigation";
import {
  type FixedRoleCapability,
  type FixedRoleRoute,
} from "./fixed-role-policy";
import { isStaffPreview, staffCan, staffCanAccessRoute } from "./platform-access.ts";
import {
  resolvePlatformActor,
  type ActivePlatformActor,
} from "./platform-auth";
import {
  platformHomeRoute,
} from "./platform-route-contract";
import { reportViewAsRefusal } from "./view-as.ts";

export { platformHomeRoute };

export async function requirePlatformActor(): Promise<ActivePlatformActor> {
  const result = await resolvePlatformActor();
  if (result.status === "anonymous") redirect("/login");
  if (result.status === "invalid") redirect("/login?error=session_invalid");
  return result.actor;
}

export async function requirePlatformStaffActor(): Promise<ActivePlatformActor> {
  return requirePlatformActor();
}

export async function requirePlatformCapability(
  capability: FixedRoleCapability,
  from: string,
): Promise<ActivePlatformActor> {
  const actor = await requirePlatformStaffActor();
  if (!staffCan(actor, capability)) {
    redirect(`/access-denied?from=${encodeURIComponent(from)}`);
  }
  return actor;
}

/**
 * UI permission hints cannot replace the object RPC check. Preview and «Смотреть как» never write.
 * Под чужими глазами страница говорит «Только просмотр» и не уходит на «нет доступа» (view-as/ViewOnlyNotice).
 */
export async function requirePlatformMutationCapability(
  capability: FixedRoleCapability,
  from: string,
): Promise<ActivePlatformActor> {
  // Отметка — до проверки права: под чужими глазами ни один уход отсюда не должен дойти до экрана.
  if ((await requirePlatformStaffActor()).viewOnly) await reportViewAsRefusal();
  const actor = await requirePlatformCapability(capability, from);
  if (isStaffPreview(actor)) redirect(`/access-denied?from=${encodeURIComponent(from)}`);
  if (actor.viewOnly) redirect(`/access-denied?from=${encodeURIComponent(from)}`);
  return actor;
}

/**
 * V3 page visibility follows the selected presentation role. This guard is
 * deliberately separate from `requirePlatformCapability`: server actions and
 * repositories continue to authorize through live object RPCs, while an Admin
 * preview cannot open pages hidden from the role being
 * previewed by typing their URL directly.
 */
export async function requireV3PageActor(
  route: FixedRoleRoute,
): Promise<ActivePlatformActor> {
  const actor = await requirePlatformStaffActor();
  if (!staffCanAccessRoute(actor, route)) {
    redirect(`/access-denied?from=${encodeURIComponent(route)}`);
  }
  return actor;
}

export async function requirePlatformMessagingActor(): Promise<ActivePlatformActor> {
  return requirePlatformCapability("messaging.read", "/inbox");
}

export async function requirePlatformMessagingSendActor(): Promise<ActivePlatformActor> {
  return requirePlatformCapability("messaging.send", "/inbox");
}

export async function requirePlatformAdmissionsActor(
  route: "/profile" = "/profile",
): Promise<ActivePlatformActor> {
  return requirePlatformCapability("admissions.read", route);
}

export async function requirePlatformSalesActor(): Promise<ActivePlatformActor> {
  return requirePlatformCapability("sales.read", "/pipeline");
}
