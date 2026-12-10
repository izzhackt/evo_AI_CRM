import Link from "next/link";

import type { Locale } from "@/lib/i18n-data";
import { getPortalStrings } from "@/lib/portal/i18n";
import type { RegistrationLinkCheck } from "@/lib/server/student-registration-link";

import { SignupConfirmationFrame } from "./SignupConfirmationFrame";

/**
 * Негодная личная ссылка менеджера (341): экран говорит, что случилось, и ведёт ко входу тех, у кого доступ уже есть, или к
 * регистрации без ссылки (с 10.12.2026 регистрация открыта всем; без `?invite=` /apply сразу открывает анкету).
 */
export function RegistrationInviteRequired({ status, locale }: Readonly<{ status: Exclude<RegistrationLinkCheck["status"], "valid">; locale: Locale }>) {
  const strings = getPortalStrings("apply", locale);
  const text = status === "used" ? strings["invite.used"]
    : status === "expired" ? strings["invite.expired"]
      : status === "unavailable" ? strings["invite.unavailable"] : strings["invite.text"];
  return (
    <SignupConfirmationFrame>
      <section aria-labelledby="registration-invite-title" className="rounded-card border border-border bg-surface px-5 py-6 sm:px-10" data-testid="registration-invite-required">
        <h1 id="registration-invite-title" className="mb-3 text-2xl font-semibold text-fg">{strings["invite.title"]}</h1>
        <p role={status === "unavailable" ? "alert" : undefined} className="mb-4 text-fg-2">{text}</p>
        <div className="flex flex-wrap gap-x-6">
          <Link href="/apply" className="inline-flex min-h-11 items-center text-accent-text underline" data-testid="registration-invite-register">{strings["invite.register"]}</Link>
          <Link href="/login" className="inline-flex min-h-11 items-center text-accent-text underline">{strings["invite.login"]}</Link>
        </div>
      </section>
    </SignupConfirmationFrame>
  );
}
