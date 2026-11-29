import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon, EyeIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AI_AGENTS_HUB_HREF } from "@/lib/v3/ai-agents-view";
import { cn } from "@/lib/utils";

import { HUB_ALL_HREF, HUB_WEEK_HREF } from "./hub-start";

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

/** Ссылка на помощника в чате WhatsApp: в верхней строке старта на компьютере и в шапке «Всех агентов». */
export function NextHubGemini({ className, testId }: Readonly<{ className?: string; testId: string }>) {
  return <Link href={GEMINI_HREF} data-testid={testId} className={cn(QUIET_LINK, className)}>{GEMINI}<QuietArrow /></Link>;
}

/**
 * «Работа за 7 дней →» — страница итогов недели (`?view=week`, решение Айвара 29.11.2026): в верхней строке старта на
 * компьютере и в шапке «Всех агентов». Без чисел: они на своей странице.
 */
export function NextHubWeekLink({ className, testId }: Readonly<{ className?: string; testId: string }>) {
  return <Link href={HUB_WEEK_HREF} data-testid={testId} className={cn(QUIET_LINK, className)}>Работа за 7 дней<QuietArrow /></Link>;
}

/** «← ИИ-агенты» над заголовком «Всех агентов» и «Работы агентов за 7 дней»: назад на старт. */
export function NextHubBack() {
  return (
    <Button variant="ghost" asChild className="-ms-3 mb-2 @2xl:ms-0.5">
      <Link href={AI_AGENTS_HUB_HREF} data-testid="v3-aia-back"><ArrowLeftIcon aria-hidden="true" /> ИИ-агенты</Link>
    </Button>
  );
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

/** «Все агенты →» — подробный список (`?view=all`): справа в верхней строке старта, на телефоне — одна под примерами. */
export function NextHubAllLink({ className, testId }: Readonly<{ className?: string; testId: string }>) {
  return <Link href={HUB_ALL_HREF} data-testid={testId} className={cn(QUIET_LINK, className)}>Все агенты<QuietArrow /></Link>;
}

/**
 * Верхняя строка старта хаба C (холст P3 «Премиум» 29.11.2026): слева — чип просмотра роли (только в просмотре), справа — тихие
 * ссылки «Все агенты», «Работа за 7 дней» и «Помощник в чате WhatsApp». Своего заголовка у строки нет: единственный h1 —
 * «Что поручить агентам?» по центру. На телефоне здесь только чип: «Все агенты» — под примерами, «Работа за 7 дней» и помощник —
 * в шапке «Всех агентов» («без перегруза»).
 */
export function NextHubHeader({ preview, previewRole }: Readonly<{ preview: boolean; previewRole: string | null }>) {
  return (
    <div className="flex flex-col items-center gap-2 @2xl:min-h-16 @2xl:flex-row @2xl:flex-wrap @2xl:justify-between @2xl:gap-x-6">
      {preview ? <NextHubPreviewChip role={previewRole} /> : null}
      <div className="hidden min-w-0 flex-wrap items-center gap-x-6 @2xl:ms-auto @2xl:flex">
        <NextHubAllLink testId="v3-aia-all" className="text-[13px] leading-5 font-medium text-fg" />
        <NextHubWeekLink testId="v3-aia-week-link" className="text-[13px] leading-5 font-medium text-fg" />
        <NextHubGemini testId="v3-aia-gemini" className="text-[13px] leading-5 font-medium text-fg" />
      </div>
    </div>
  );
}
