"use client";

import { useEffect, useState } from "react";

import { aiProfileRows, type AiAnswerResult, type AiSuggestedPackage } from "@/lib/v3/ai-agent";

import { InboxAiPartnership, useAiPartnership } from "./InboxAiPartnership";

export type PackageState = "idle" | "adding" | "added" | "failed";

/** Готовый пакет: кнопка только кладёт текст и файлы в поле ответа, отправляет сотрудник. Состояние живёт в окне. */
function PackageRow({ suggested, disabled, state, onAdd }: Readonly<{
  suggested: AiSuggestedPackage; disabled: boolean; state: PackageState; onAdd: () => void;
}>) {
  const off = disabled || state === "adding" || state === "added";
  return (
    <div className="mt-2" data-testid="v3-ai-package">
      <p className="break-words t-body-compact text-fg">Готовый пакет: «{suggested.title}»</p>
      <button type="button" className="v3-ai-link t-label" aria-disabled={off || undefined} onClick={() => { if (!off) onAdd(); }}>
        {state === "adding" ? "Добавляю…" : state === "added" ? "Пакет уже в поле" : "Добавить пакет в поле"}
      </button>
      {state === "failed" ? <p className="v3-ai-flag" data-tone="danger" role="alert">Не удалось добавить пакет. Найдите его через «/» в поле ответа.</p> : null}
    </div>
  );
}

/** «Что сделать вам»: похоже ли на сотрудничество, шаг для сотрудника и пакет. Клиент этого не видит. */
export function InboxAiNextStep({ titleId, conversationId, result, stale, packageState, onAddPackage, onHasPackage }: Readonly<{
  titleId: string; conversationId: string; result: AiAnswerResult; stale: boolean; packageState: PackageState;
  onAddPackage: (id: string) => void; onHasPackage: (id: string) => Promise<boolean>;
}>) {
  const partnership = useAiPartnership(conversationId, result.partnership);
  const packageId = result.package?.id ?? null;
  /** Пока неизвестно, есть ли пакет у этого сотрудника, его не показываем. */
  const [known, setKnown] = useState(false);
  useEffect(() => {
    if (!packageId) return;
    let current = true;
    void onHasPackage(packageId).then((has) => { if (current) setKnown(has); });
    return () => { current = false; };
  }, [packageId, onHasPackage]);
  const suggested = known ? result.package : null;
  if (!result.nextStep && !suggested && !partnership.visible) return null;
  return (
    <section className="v3-ai-section" aria-labelledby={`${titleId}-next`} data-testid="v3-ai-next-step">
      <h3 id={`${titleId}-next`} className="t-caption text-fg-3">Что сделать вам</h3>
      <InboxAiPartnership reason={result.partnership} mark={partnership} />
      {result.nextStep ? <p className="mt-1 whitespace-pre-wrap break-words t-body-compact text-fg">{result.nextStep}</p> : null}
      {suggested ? <PackageRow suggested={suggested} disabled={stale} state={packageState} onAdd={() => onAddPackage(suggested.id)} /> : null}
    </section>
  );
}

/** «Что известно»: факты о клиенте из самой переписки и «Данных продажи». */
export function InboxAiProfile({ titleId, result }: Readonly<{ titleId: string; result: AiAnswerResult }>) {
  const rows = aiProfileRows(result.profile);
  if (rows.length === 0) return null;
  return (
    <section className="v3-ai-section" aria-labelledby={`${titleId}-known`} data-testid="v3-ai-profile">
      <h3 id={`${titleId}-known`} className="t-caption text-fg-3">Что известно о клиенте</h3>
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 t-body-compact">
        {rows.map((row) => (
          <div key={row.key} className="contents">
            <dt className="text-fg-3">{row.label}</dt>
            <dd className="break-words text-fg">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
