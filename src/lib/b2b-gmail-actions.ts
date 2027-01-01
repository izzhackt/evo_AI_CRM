"use server";

/**
 * «Gmail для B2B». Подключать и отключать ящик может только настоящий администратор; отправить письмо — тот, кто по базе
 * отвечает партнёрам. В просмотре роли и в режиме чтения не пишет никто.
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { isStaffPreview } from "./platform-access";
import { requirePlatformStaffActor } from "./platform-guards";
import { disconnectB2bGmail, startB2bGmailSignIn } from "./server/b2b-gmail";
import { sendB2bGmailLetter } from "./server/b2b-gmail-send";
import { parseB2bId } from "./v3/b2b";
import type { B2bGmailSendResult } from "./v3/b2b-gmail";

const SETTINGS = "/settings?section=integrations";

async function adminOrganization(): Promise<string> {
  const actor = await requirePlatformStaffActor();
  if (actor.systemRole !== "admin" || isStaffPreview(actor) || actor.viewOnly) redirect("/access-denied?from=%2Fsettings");
  return actor.organizationId;
}

export async function startB2bGmailSignInAction(): Promise<void> {
  const organizationId = await adminOrganization();
  const result = await startB2bGmailSignIn(organizationId, (await headers()).get("host"));
  redirect("url" in result ? result.url : `${SETTINGS}&gmail=${result.notice}`);
}

export async function disconnectB2bGmailAction(): Promise<void> {
  const organizationId = await adminOrganization();
  redirect(`${SETTINGS}&gmail=${await disconnectB2bGmail(organizationId)}`);
}

const short = (value: unknown, limit: number): value is string => typeof value === "string" && value.length <= limit;

/** Нажатие «Отправить» в «Партнёрах». Получателя, правила и неизменность текста ещё раз проверяет база. */
export async function sendB2bGmailLetterAction(input: Readonly<{
  messageId: string; to: string; subject: string; body: string;
}>): Promise<B2bGmailSendResult> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor) || actor.viewOnly) return { status: "forbidden" };
  const messageId = parseB2bId(input?.messageId);
  if (!messageId || !short(input.to, 320) || !short(input.subject, 998) || !short(input.body, 8000)) {
    return { status: "unavailable" };
  }
  try {
    return await sendB2bGmailLetter(actor.organizationId, { messageId, to: input.to, subject: input.subject, body: input.body });
  } catch {
    // Связь оборвалась на полпути: исход неизвестен, повторять вслепую нельзя.
    return { status: "unknown" };
  }
}
