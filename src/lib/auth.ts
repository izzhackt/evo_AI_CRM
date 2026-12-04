import type { FixedRole } from "./fixed-role-policy";
import {
  resolvePlatformActor,
  type ActivePlatformActor,
} from "./platform-auth";

export type SessionUser = Readonly<{
  id: string;
  authUserId: string;
  email: string;
  name: string;
  presentationRole: FixedRole | null;
  systemRole: "admin" | "staff";
}>;

function actorToSessionUser(actor: ActivePlatformActor): SessionUser {
  return {
    id: actor.profileId,
    authUserId: actor.authUserId,
    email: actor.email,
    name: actor.displayName,
    presentationRole: actor.presentationRole,
    systemRole: actor.systemRole,
  };
}

export async function currentUser(): Promise<SessionUser | null> {
  const result = await resolvePlatformActor();
  return result.status === "authenticated"
    ? actorToSessionUser(result.actor)
    : null;
}
