"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";

import { HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { aiAutoPackageLine, type AiAutoPackage } from "@/lib/v3/ai-auto-packages";
import { setAiAutoPackageAction } from "@/lib/v3/ai-auto-packages-actions";

/**
 * «Ночной автоответ» общего пакета — только администратору. Разрешается то, что уже сохранено и показано в окне: с
 * несохранёнными правками или после чужой правки кнопка ждёт.
 */
export function AutoAnswerRow({ packageId, item, stale, unsaved }: Readonly<{ packageId: string; item: AiAutoPackage; stale: boolean; unsaved: boolean }>) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const line = aiAutoPackageLine(item);
  const blocked = unsaved || (line.action.allow && (stale || item.problem !== null));
  const change = () => start(async () => {
    try {
      setError(await setAiAutoPackageAction(packageId, line.action.allow, item.version));
    } catch (cause) {
      // Переход на вход должен дойти до роутера; остальное — сказать и дать повторить.
      unstable_rethrow(cause);
      setError("Не получилось. Повторите.");
    }
  });
  return (
    <section aria-label="Ночной автоответ" className="mt-4 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1 t-label text-fg">Ночной автоответ
            <HelpTip label="Пояснение: ночной автоответ">Разрешённый пакет помощник может приложить к ответу ночью. Любая правка пакета снимает разрешение.</HelpTip>
          </p>
          <p className={`t-meta ${line.problem || stale ? "text-danger" : "text-fg-3"}`}>
            {unsaved ? "Сначала сохраните изменения" : stale ? "Пакет изменили. Откройте его заново." : line.text}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={pending || blocked} onClick={change}>
          {pending ? "Сохраняем…" : line.action.label}
        </Button>
      </div>
      {error ? <p role="alert" className="mt-1 t-meta text-danger">{error}</p> : null}
    </section>
  );
}
