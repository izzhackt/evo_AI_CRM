"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";

import { HelpTip, StatusBadge } from "@/components/kit";
import { shortPersonName } from "@/components/staff/queue/person-name";
import type { AiActionState } from "@/lib/platform-ai-agent-actions";
import { aiDateTime } from "@/lib/v3/ai-agent";
import { AI_CHANNELS, AI_CHANNEL_COPY as copy, type AiChannel, type AiChannels } from "@/lib/v3/ai-agent-channels";

type State = AiActionState & Readonly<{ saved: string | null }>;

/**
 * «Где работает помощник»: независимые переключатели WhatsApp и Instagram
 * (план §4.2 п. 6). Меняет только администратор (решает база), просмотр роли и
 * остальные видят состояние. Выключенный канал помощник не обслуживает ни днём,
 * ни ночью.
 */
export function AiChannelSettings({ channels, preview, requestId: initialRequestId, action, buttonClassName }: Readonly<{
  channels: AiChannels | null;
  preview: boolean;
  requestId: string;
  action: (previous: AiActionState, form: FormData) => Promise<AiActionState>;
  buttonClassName: string;
}>) {
  const [requestId, setRequestId] = useState(initialRequestId);
  const [state, run, pending] = useActionState(async (previous: State, form: FormData): Promise<State> => {
    const channel = form.get("channel") as AiChannel;
    const enabled = form.get("enabled") === "true";
    try {
      const result = await action(previous, form);
      if (result.status === "saved" || result.status === "invalid") setRequestId(crypto.randomUUID());
      return { ...result, saved: result.status === "saved" ? copy.saved(channel, enabled) : null };
    } catch {
      return { status: "unavailable", requestId: previous.requestId, saved: null };
    }
  }, { status: "idle", requestId: null, saved: null });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => run(form));
  }

  return (
    <section aria-labelledby="ai-channels-title" className="grid gap-2 border-t border-border pt-4" data-testid="v3-ai-channels">
      <div className="flex items-center gap-1">
        <h3 id="ai-channels-title" className="t-item text-fg">{copy.title}</h3>
        <HelpTip label={`Пояснение: ${copy.title}`}>{copy.about}</HelpTip>
      </div>
      {channels === null ? (
        <p role="alert" className="t-body-compact text-fg-2">{copy.unavailable}</p>
      ) : (
        <ul className="grid gap-2">
          {AI_CHANNELS.map(({ key, label }) => {
            const on = channels[key];
            const changed = channels.changes[key];
            return (
              <li key={key} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1" data-testid={`v3-ai-channel-${key}`} data-enabled={on}>
                <span className="w-24 t-body-compact text-fg">{label}</span>
                <span className="w-24"><StatusBadge label={on ? copy.on : copy.off} tone={on ? "ok" : "neutral"} /></span>
                {channels.canManage && !preview ? (
                  <form aria-busy={pending} onSubmit={submit}>
                    <input type="hidden" name="request_id" value={requestId} />
                    <input type="hidden" name="channel" value={key} />
                    <input type="hidden" name="enabled" value={String(!on)} />
                    <button type="submit" className={buttonClassName} disabled={pending} aria-label={copy.action(key, !on)}>
                      {on ? copy.disable : copy.enable}
                    </button>
                  </form>
                ) : null}
                <span className="t-meta text-fg-3" title={changed?.byName ?? undefined} data-testid={`v3-ai-channel-${key}-changed`}>
                  {changed ? copy.changed(aiDateTime(changed.at), changed.byName && shortPersonName(changed.byName)) : copy.untouched}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" className="t-body-compact text-fg-2" data-testid="v3-ai-channels-status">{state.saved}</p>
      {state.status !== "idle" && state.status !== "saved"
        ? <p role="alert" className="t-body-compact text-danger">{state.status === "forbidden" ? copy.forbidden : copy.failed}</p> : null}
    </section>
  );
}
