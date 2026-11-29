import Link from "next/link";
import { ArrowRightIcon, EyeIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/** Помощник Gemini в чате WhatsApp — не агент каталога, своя страница `/ai-agent`. */
const GEMINI_HREF = "/ai-agent";
const GEMINI = "Помощник в чате WhatsApp";
/**
 * Тихая ссылка (решение Айвара 29.11.2026: без постоянного подчёркивания): отдельно стоящая ссылка узнаётся по стрелке «→»
 * после текста (не только по цвету), подчёркивание — под курсором и при фокусе. Ссылки внутри предложения остаются подчёркнутыми.
 */
export const QUIET_LINK = "inline-flex min-h-11 items-center gap-1 whitespace-nowrap underline-offset-4 hover:text-fg hover:underline focus-visible:underline";
/** Стрелка тихой ссылки — рисунок, читалке не нужна. */
export function QuietArrow() {
  return <ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />;
}

/** Ссылка на помощника в чате WhatsApp: в верхней строке на компьютере, внизу хаба на телефоне. */
export function NextHubGemini({ className, testId }: Readonly<{ className?: string; testId: string }>) {
  return <Link href={GEMINI_HREF} data-testid={testId} className={cn(QUIET_LINK, className)}>{GEMINI}<QuietArrow /></Link>;
}

/** Просмотр роли администратором: маленький нейтральный чип вместо плашки — кнопки действий отключены. */
export function NextHubPreviewChip({ role }: Readonly<{ role: string | null }>) {
  return (
    <p className="inline-flex min-h-8 max-w-full items-center gap-2 rounded-full border border-border ps-2.5 pe-3 t-caption text-fg-2" data-testid="v3-aia-preview">
      <EyeIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
      <span className="min-w-0">{role ? `Глазами роли «${role}»` : "Глазами роли"} · действия отключены</span>
    </p>
  );
}

/**
 * Верхняя строка старта хаба C (холст владельца 29.11.2026): слева — чип просмотра роли (только в просмотре), справа — итоги
 * за 7 дней по агентам роли и помощник в чате WhatsApp. Своего заголовка у строки нет: единственный h1 — «Что поручить
 * агентам?» по центру. На телефоне чип и итоги — по центру одна под другой, помощник уходит в ссылки внизу.
 */
export function NextHubHeader({ week, preview, previewRole }: Readonly<{ week: string | null; preview: boolean; previewRole: string | null }>) {
  return (
    <div className="flex flex-col items-center gap-2 @2xl:min-h-11 @2xl:flex-row @2xl:flex-wrap @2xl:justify-between @2xl:gap-x-6">
      {preview ? <NextHubPreviewChip role={previewRole} /> : null}
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-5 @2xl:ms-auto">
        {week ? <p className="text-center t-meta text-fg-3 tabular-nums" data-testid="v3-aia-week-line">{week}</p> : null}
        <NextHubGemini testId="v3-aia-gemini" className="hidden t-caption text-fg @2xl:inline-flex" />
      </div>
    </div>
  );
}
