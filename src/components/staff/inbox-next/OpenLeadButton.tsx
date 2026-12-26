"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { UserRoundIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { openConversationLeadAction } from "@/lib/platform-conversation-lead-actions";

/**
 * Чат без лида (26.12.2026): имя и «Карточка лида» в шапке открывают карточку — сервер находит лида по номеру или заводит
 * нового. Отказ — строкой под кнопкой.
 */
export function OpenLeadButton({ conversationId, name }: Readonly<{ conversationId: string; name?: string }>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const open = () => startTransition(async () => {
    setError(null);
    const result = await openConversationLeadAction(conversationId, crypto.randomUUID())
      .catch(() => ({ status: "refused" as const, message: "Ответ сервера не получен. Повторите." }));
    if (result.status === "ready") router.push(`/profile?id=${result.leadId}`);
    else setError(result.message);
  });
  if (name !== undefined) {
    return (
      <button type="button" onClick={open} disabled={pending} title={`Карточка лида: ${name}`} data-testid="v3-inbox-lead-name"
        className="max-w-full truncate align-bottom underline underline-offset-4 disabled:text-fg-2">
        {name}
      </button>
    );
  }
  return (
    <span className="flex min-w-0 flex-col items-end">
      <Button type="button" variant="ghost" onClick={open} disabled={pending} title="Карточка лида" data-testid="v3-inbox-open-lead" className="@max-2xl:w-11 @max-2xl:px-0">
        <UserRoundIcon aria-hidden="true" />
        <span className="@max-2xl:sr-only">{pending ? "Открываем…" : "Карточка лида"}</span>
      </Button>
      {error ? <span role="alert" className="t-meta text-danger">{error}</span> : null}
    </span>
  );
}
