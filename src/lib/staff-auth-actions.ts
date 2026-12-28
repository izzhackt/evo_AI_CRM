"use server";

import { cookies } from "next/headers";
import { resumeStudentApplication } from "./server/student-signup-runtime";
import { redirect } from "next/navigation";

import { canAdminSelectEffectiveRole } from "./fixed-role-policy";
import {
  ADMIN_ROLE_PREVIEW_COOKIE,
  resolvePlatformActor,
} from "./platform-auth";
import { portalTargetAfterSignIn } from "./portal/consent-gate-rpc";
import { createSupabaseServerClient } from "./supabase/server";
import { VIEW_AS_COOKIE } from "./view-as";
import { SESSION_ONLY_COOKIE } from "./session-cookie";
import { resolveStudentLoginEmail } from "./server/student-login";
import { readVerifiedPlatformAuthority } from "./supabase/platform-authority";
import { readVerifiedStudentPortalAuthority } from "./supabase/student-portal-authority";
import { createTrustedStudentInviteReceiptStore } from "./server/student-invite-session-runtime";
import { readVerifiedStudentInviteSession } from "./server/student-invite-session";
import { hasTemporaryPassword, NEW_PASSWORD_PATH } from "./student-account-contract";

export type StaffLoginActionState =
  | "accessDenied"
  | "authUnavailable"
  | "staffAccessDenied"
  | null;

function submittedValue(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function logStaffAuthFailure(
  stage: "credentials" | "claims" | "authority",
  error: Readonly<{ code?: string; name?: string; status?: number }> | null,
): void {
  console.warn(
    JSON.stringify({
      event: "staff_auth_rejected",
      stage,
      code: error?.code ?? error?.name ?? "authority_rejected",
      status: error?.status ?? null,
      service: "evo-crm",
    }),
  );
}

/** Вход и выход начинают с чистого листа: ни просмотра роли, ни «Смотреть как» от прошлого входа. */
async function clearAdminPreview(): Promise<void> {
  const store = await cookies();
  store.delete(ADMIN_ROLE_PREVIEW_COOKIE);
  store.delete(VIEW_AS_COOKIE);
}

export async function loginStaffAction(
  _previousState: StaffLoginActionState,
  form: FormData,
): Promise<StaffLoginActionState> {
  const login = submittedValue(form, "email").trim();
  const usesAdminAlias = login.toLowerCase() === "admin";
  let email = usesAdminAlias
    ? (process.env.EVO_STAFF_ADMIN_LOGIN_EMAIL ?? "").trim().toLowerCase()
    : login;
  // 07.11.2026: студент входит по логину вида имя.фамилия (340). Почта находится на сервере и в браузер не уходит;
  // неизвестный логин отвечает так же, как неверный пароль.
  if (!usesAdminAlias && !login.includes("@")) {
    const resolved = await resolveStudentLoginEmail(login);
    if (resolved.status === "unavailable") return "authUnavailable";
    email = resolved.status === "found" ? resolved.email : "";
  }
  const password = submittedValue(form, "password");
  // «Это моё устройство»: без галочки вход живёт до закрытия браузера.
  const rememberDevice = submittedValue(form, "remember_device") === "1";
  if (
    email.length === 0 ||
    email.length > 320 ||
    password.length === 0 ||
    password.length > 4096
  ) {
    return "accessDenied";
  }

  let redirectTarget: "/" | "/portal" | "/portal/privacy" | "/auth/account-pending" | "/apply" | "/apply/status" | typeof NEW_PASSWORD_PATH | null = null;
  try {
    // От прошлого входа может остаться «Смотреть как». Его убираем до создания клиентов: иначе база (и служебный клиент
    // тоже) ответила бы за другого человека прямо во время входа, и администратор не мог бы войти, пока cookie не кончится.
    (await cookies()).delete(VIEW_AS_COOKIE);
    const client = await createSupabaseServerClient({ sessionOnly: !rememberDevice });
    const { error: signInError } = await client.auth.signInWithPassword({
      email,
      password,
    });
    if (signInError) {
      logStaffAuthFailure("credentials", signInError);
      return "accessDenied";
    }
    const cookieStore = await cookies();
    if (rememberDevice) {
      cookieStore.delete(SESSION_ONLY_COOKIE);
    } else {
      cookieStore.set(SESSION_ONLY_COOKIE, "1", {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
      });
    }

    const { data: claimsData, error: claimsError } = await client.auth.getClaims();
    if (claimsError || !claimsData?.claims) {
      logStaffAuthFailure("claims", claimsError);
      await client.auth.signOut({ scope: "local" });
      return "accessDenied";
    }

    const staffAuthority = await readVerifiedPlatformAuthority(
      client,
      claimsData.claims,
    );
    // The alias only selects a configured Auth email. The password and current
    // protected Admin identity are still verified by Supabase and the database.
    if (usesAdminAlias && (staffAuthority.status !== "authenticated"
      || staffAuthority.authority.systemRole !== "admin"
      || claimsData.claims.email?.toLowerCase() !== email)) {
      await client.auth.signOut({ scope: "local" });
      return staffAuthority.status === "unavailable" ? "authUnavailable" : "accessDenied";
    }
    if (staffAuthority.status === "authenticated") {
      redirectTarget = "/";
    } else if (staffAuthority.status === "unavailable") {
      return "authUnavailable";
    } else {
      const studentAuthority = await readVerifiedStudentPortalAuthority(
        client,
        claimsData.claims,
      );
      if (studentAuthority.status === "authenticated") {
        // 356: без решения о Политике и ИИ сразу на экран «Конфиденциальность» (см. portalTargetAfterSignIn).
        redirectTarget = await portalTargetAfterSignIn(client);
      } else if (studentAuthority.status === "unavailable") {
        return "authUnavailable";
      } else {
        const inviteSession = await readVerifiedStudentInviteSession(
          client,
          createTrustedStudentInviteReceiptStore(),
        );
        if (inviteSession.status === "unavailable") return "authUnavailable";
        if (
          inviteSession.status === "authenticated" &&
          inviteSession.receipt.accountPending
        ) {
          redirectTarget = "/auth/account-pending";
        } else {
          const application = await resumeStudentApplication(client);
          if (application === "unverified") {
            logStaffAuthFailure("authority", null);
            await client.auth.signOut({ scope: "local" });
            return "staffAccessDenied";
          }
          redirectTarget = application === "saved" ? "/apply/status" : "/apply";
        }
      }
    }
    // 342: студент с временным паролем от администратора сначала придумывает свой.
    if (redirectTarget !== "/" && hasTemporaryPassword(claimsData.claims.app_metadata)) redirectTarget = NEW_PASSWORD_PATH;
    await clearAdminPreview();
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "staff_auth_unavailable",
        code: error instanceof Error ? error.name : "unknown_error",
        service: "evo-crm",
      }),
    );
    return "authUnavailable";
  }
  if (!redirectTarget) return "authUnavailable";
  redirect(redirectTarget);
}

export async function logoutStaffAction(): Promise<void> {
  try {
    const client = await createSupabaseServerClient({ ownIdentity: true });
    await client.auth.signOut({ scope: "local" });
  } finally {
    await clearAdminPreview();
    (await cookies()).delete(SESSION_ONLY_COOKIE);
  }
  redirect("/login");
}

export async function selectStaffRolePreviewAction(
  form: FormData,
): Promise<void> {
  const result = await resolvePlatformActor();
  if (result.status !== "authenticated") redirect("/login");

  const requestedRole = form.get("role");
  if (!canAdminSelectEffectiveRole(result.actor.systemRole, requestedRole)) {
    redirect("/access-denied?from=%2Fsettings");
  }

  (await cookies()).set(ADMIN_ROLE_PREVIEW_COOKIE, requestedRole, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60,
  });
  redirect("/");
}
