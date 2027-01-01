"use client";

import { useState } from "react";

import { aiProfileRows, type AiAnswerResult, type AiSuggestedPackage } from "@/lib/v3/ai-agent";

type PackageState = "idle" | "adding" | "added" | "failed";

/** Готовый пакет: кнопка только кладёт текст и файлы в поле ответа, отправляет сотрудник. */
function PackageRow({ suggested, disabled, onInsert }: Readonly<{
  suggested: AiSuggestedPackage; disabled: boolean; onInsert: (id: string) => Promise<boolean>;
}>) {
  const [state, setState] = useState<PackageState>("idle");
  const off = disabled || state === "adding" || state === "added";
  return (
    <div className="mt-2" data-testid="v3-ai-package">
      <p className="break-words t-body-compact text-fg">Готовый пакет: «{suggested.title}»</p>
      <button
        type="button"
        className="v3-ai-link t-label"
        aria-disabled={off || undefined}
        onClick={() => {
          if (off) return;
          setState("adding");
          void onInsert(suggested.id).then((done) => setState(done ? "added" : "failed"), () => setState("failed"));
        }}
      >
        {state === "adding" ? "Добавляю…" : state === "added" ? "Пакет уже в поле" : "Добавить пакет в поле"}
      </button>
      {state === "failed" ? <p className="v3-ai-flag" data-tone="danger" role="alert">Не удалось добавить пакет. Найдите его через «/» в поле ответа.</p> : null}
    </div>
  );
}

/** «Что сделать вам»: похоже ли на сотрудничество, шаг для сотрудника и пакет. Клиент этого не видит. */
export function InboxAiNextStep({ titleId, result, stale, onInsertPackage }: Readonly<{
  titleId: string; result: AiAnswerResult; stale: boolean; onInsertPackage: (id: string) => Promise<boolean>;
}>) {
  if (!result.nextStep && !result.package && !result.partnership) return null;
  return (
    <section className="v3-ai-section" aria-labelledby={`${titleId}-next`} data-testid="v3-ai-next-step">
      <h3 id={`${titleId}-next`} className="t-caption text-fg-3">Что сделать вам</h3>
      {result.partnership ? (
        <p className="v3-ai-flag" data-testid="v3-ai-partnership">Похоже на сотрудничество. {result.partnership}</p>
      ) : null}
      {result.nextStep ? <p className="mt-1 whitespace-pre-wrap break-words t-body-compact text-fg">{result.nextStep}</p> : null}
      {result.package ? <PackageRow key={result.package.id} suggested={result.package} disabled={stale} onInsert={onInsertPackage} /> : null}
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
