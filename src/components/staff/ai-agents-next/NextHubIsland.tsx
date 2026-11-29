import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";

import { pluralRu } from "@/lib/v3/ai-agents-view";

/**
 * Тёмный островок внизу хаба v2 (холст владельца 27.11.2026): «N ждут решения» и «Разобрать» — в «На одобрение» агента, у
 * которого их больше всего (общей очереди нет, у каждого агента своя). Плавает над списком у нижнего края окна (`sticky`),
 * на телефоне — над панелью вкладок; когда ждать нечего, островка нет. Инициалы — адресаты свежих черновиков (только
 * буквы, рисунок: число сказано словами), на телефоне их нет.
 */
export function NextHubIsland({ total, href, faces }: Readonly<{ total: number; href: string; faces: readonly string[] }>) {
  return (
    <Link
      href={href}
      data-testid="v3-aia-island"
      className="v3-aia-island sticky bottom-[calc(var(--shell-tabbar,0px)+var(--shell-safe-bottom,0px)+0.75rem)] z-20 mx-auto mt-6 flex h-[60px] w-full max-w-[26.25rem] items-center gap-2.5 rounded-full bg-fg ps-[1.375rem] pe-2 text-surface @2xl:bottom-8 @2xl:h-[68px] @2xl:gap-3.5 @2xl:ps-4 @2xl:pe-3"
    >
      {faces.length > 0 ? (
        <span aria-hidden="true" className="hidden shrink-0 items-center @2xl:flex">
          {faces.map((face, index) => (
            <span
              key={`${face}-${index}`}
              className={`flex size-9 items-center justify-center rounded-full border-2 border-fg bg-fg-2 t-caption text-surface ${index > 0 ? "-ms-2" : ""}`}
            >
              {face}
            </span>
          ))}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate t-section text-surface">
        <span className="tabular-nums">{total}</span> {pluralRu(total, ["ждёт", "ждут", "ждут"])} решения
      </span>
      <span className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full bg-bg ps-3.5 pe-2.5 t-label text-fg @2xl:gap-1.5 @2xl:ps-[1.125rem] @2xl:pe-3">
        Разобрать
        <ArrowRightIcon aria-hidden="true" className="size-4" strokeWidth={2} />
      </span>
    </Link>
  );
}
