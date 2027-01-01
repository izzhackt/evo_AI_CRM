"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import {
  dismissPartnershipHintAction, loadPartnershipHintAction, moveToPartnershipAction, type PartnershipHint,
} from "@/lib/ai-partnership-actions";

type Step = "idle" | "moving" | "moved" | "dismissing" | "dismissed" | "forbidden" | "unsorted" | "moveFailed" | "dismissFailed";

const UNSORTED = "Лид ещё никто не ведёт: сначала возьмите его в «Неразобранном».";
const FAILURES: Partial<Record<Step, string>> = {
  unsorted: UNSORTED,
  forbidden: "Нет доступа к этому лиду: переведёт его ответственный или администратор.",
  moveFailed: "Не получилось перевести. Обновите страницу и повторите.",
  dismissFailed: "Не получилось скрыть. Повторите.",
};

/** Метка помощника: база решает, показывать ли её (скрыта кнопкой, лид уже на «Сотрудничестве», чат партнёра). */
export function useAiPartnership(conversationId: string, reason: string) {
  const router = useRouter();
  /** undefined — ещё читаем (метку не мигаем), null — прочитать не вышло (метка без кнопок). */
  const [hint, setHint] = useState<PartnershipHint | null | undefined>(undefined);
  const [step, setStep] = useState<Step>("idle");
  /** Отказ, после которого повторять нечего: кнопка перевода больше не появляется. */
  const [blocked, setBlocked] = useState<"forbidden" | "unsorted" | null>(null);
  useEffect(() => {
    if (!reason) return;
    let current = true;
    void loadPartnershipHintAction(conversationId).catch(() => null).then((value) => { if (current) setHint(value); });
    return () => { current = false; };
  }, [conversationId, reason]);
  return {
    visible: Boolean(reason) && hint !== undefined && step !== "dismissed" && (hint === null || hint.show || step === "moved"),
    movable: (hint?.movable ?? false) && !blocked,
    unsorted: (hint?.unsorted ?? false) || blocked === "unsorted",
    step,
    async move() {
      setStep("moving");
      const result = await moveToPartnershipAction(conversationId).catch(() => "failed" as const);
      if (result === "forbidden" || result === "unsorted") setBlocked(result);
      setStep(result === "failed" ? "moveFailed" : result);
      // Этап виден в шапке чата и панели лида: перечитываем страницу, как после правки в самой панели.
      if (result === "moved") router.refresh();
    },
    async dismiss() {
      setStep("dismissing");
      const ok = await dismissPartnershipHintAction(conversationId, reason).catch(() => false);
      setStep(ok ? "dismissed" : "dismissFailed");
    },
  };
}

export function InboxAiPartnership({ reason, mark }: Readonly<{ reason: string; mark: ReturnType<typeof useAiPartnership> }>) {
  if (!mark.visible) return null;
  const busy = mark.step === "moving" || mark.step === "dismissing";
  const failure = FAILURES[mark.step];
  return (
    <div data-testid="v3-ai-partnership">
      <p className="v3-ai-flag">Похоже на сотрудничество. {reason}</p>
      {mark.unsorted && !failure && mark.step !== "moved" ? <p className="mt-1 t-body-compact text-fg-2">{UNSORTED}</p> : null}
      {mark.step === "moved" ? <p className="mt-1 t-body-compact text-fg" role="status">Лид переведён в «Сотрудничество».</p> : (
        <div className="flex flex-wrap gap-x-3">
          {mark.movable ? (
            <button type="button" className="v3-ai-link t-label" aria-disabled={busy || undefined}
              onClick={() => { if (!busy) void mark.move(); }}>
              {mark.step === "moving" ? "Перевожу…" : "Перевести в Сотрудничество"}
            </button>
          ) : null}
          <button type="button" className="v3-ai-link t-label" aria-disabled={busy || undefined}
            onClick={() => { if (!busy) void mark.dismiss(); }}>
            Не сотрудничество
          </button>
        </div>
      )}
      {failure ? <p className="v3-ai-flag" data-tone="danger" role="alert">{failure}</p> : null}
    </div>
  );
}
