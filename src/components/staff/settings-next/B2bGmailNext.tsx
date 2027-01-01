"use client";

import { AlertTriangleIcon, CircleCheckIcon, CircleIcon } from "lucide-react";
import { useFormStatus } from "react-dom";

import { KeyFacts, WidgetCard } from "@/components/kit";
import { B2bGmailDisconnect } from "@/components/staff/settings-next/B2bGmailDisconnect";
import { Button } from "@/components/ui/button";
import { startB2bGmailSignInAction } from "@/lib/b2b-gmail-actions";
import { formatBishkekMoment } from "@/lib/marketing-view";
import {
  B2B_GMAIL_ERROR_LABELS, B2B_GMAIL_MAILBOX, B2B_GMAIL_NOTICES, b2bGmailText, type B2bGmailView,
} from "@/lib/v3/b2b-gmail";

/** В базе есть ящик (токен и письма), даже если сейчас он не работает. */
const linkedTo = (status: B2bGmailView["status"]) => status !== null && status.state !== "none";

function headline({ configured, status }: B2bGmailView) {
  if (!configured) {
    return linkedTo(status)
      ? [AlertTriangleIcon, "text-warn", "Ящик не работает"] as const
      : [CircleIcon, "text-fg-3", "Почта не подключена"] as const;
  }
  if (!status) return [AlertTriangleIcon, "text-warn", "Не удалось прочитать состояние"] as const;
  if (status.state === "none") return [CircleIcon, "text-fg-3", "Почта не подключена"] as const;
  if (status.state === "reconnect") return [AlertTriangleIcon, "text-danger", "Нужно подключить заново"] as const;
  return status.errorCode
    ? [AlertTriangleIcon, "text-warn", "Подключён, синхронизация не прошла"] as const
    : [CircleCheckIcon, "text-ok", "Подключён"] as const;
}

// Без красной: в «Интеграциях» несколько блоков, а сплошной красный на странице один (DESIGN.md).
function Submit({ children }: Readonly<{ children: string }>) {
  const { pending } = useFormStatus();
  return <Button type="submit" variant="outline" disabled={pending}>{pending ? "Подождите…" : children}</Button>;
}

function Actions({ state, letters, signIn }: Readonly<{ state: "none" | "connected" | "reconnect"; letters: number; signIn: boolean }>) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {signIn ? (
        <form action={startB2bGmailSignInAction}>
          <Submit>{state === "none" ? "Подключить" : "Переподключить"}</Submit>
        </form>
      ) : null}
      {state === "none" ? null : <B2bGmailDisconnect letters={letters} />}
    </div>
  );
}

/**
 * «Gmail для B2B» (Настройки → Интеграции, план §6.2.3): общий ящик для «Партнёров». Состояние словом, последняя
 * синхронизация и причина сбоя простыми словами; подключает и отключает только администратор.
 */
export function B2bGmailNext({ view, notice }: Readonly<{ view: B2bGmailView; notice?: string }>) {
  const { configured, status, readOnly } = view;
  const [Icon, tone, word] = headline(view);
  const answer = b2bGmailText(B2B_GMAIL_NOTICES, notice);
  const linked = linkedTo(status);
  return (
    <WidgetCard headingLevel={3} title="Gmail для B2B" bodyClassName="grid gap-4"
      help={`Подключается только ${B2B_GMAIL_MAILBOX}. CRM сохраняет письма, где есть адрес партнёра, остальную почту не сохраняет. Отправляет письма только человек. «Отключить» удаляет загруженные из ящика письма.`}>
      <div className="grid gap-4" data-testid="v3-settings-b2b-gmail">
        {answer ? <p role="status" className={`t-body-compact ${answer.ok ? "text-ok" : "text-warn"}`}>{answer.text}</p> : null}
        <p className="flex items-center gap-1.5 t-body-compact text-fg"><Icon aria-hidden="true" className={`size-4 shrink-0 ${tone}`} />{word}</p>
        {status?.errorCode ? (
          <p className="t-body-compact text-fg-2">{b2bGmailText(B2B_GMAIL_ERROR_LABELS, status.errorCode) ?? "Повторим сами."}</p>
        ) : null}
        {status && linked ? (
          <KeyFacts columns={3} facts={[
            { label: "Ящик", value: B2B_GMAIL_MAILBOX },
            { label: "Синхронизация", value: status.loading ? "Загружаем письма…" : status.syncedAt ? formatBishkekMoment(status.syncedAt) : "Ещё не было" },
            { label: "Адресов партнёров", value: String(status.addresses) },
          ]} />
        ) : null}
        {!configured ? (
          <p className="t-body-compact text-fg-2">
            {linked ? "На сервере нет ключей Google: синхронизация и отправка стоят." : "Сначала нужно добавить ключи Google на сервере."}
          </p>
        ) : null}
        {/* Без ключей подключать нечем, но отключить (удалить токен и письма) можно всегда. */}
        {status && !readOnly && (configured || linked) ? <Actions state={status.state} letters={status.letters} signIn={configured} /> : null}
      </div>
    </WidgetCard>
  );
}
