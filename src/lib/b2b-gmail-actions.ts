"use server";

/** «Gmail для B2B»: только настоящий администратор и не в просмотре. */
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { isStaffPreview } from "./platform-access";
import { requirePlatformStaffActor } from "./platform-guards";
import { disconnectB2bGmail, startB2bGmailSignIn } from "./server/b2b-gmail";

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
