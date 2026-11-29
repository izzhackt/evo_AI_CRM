import Link from "next/link";

import { cn } from "@/lib/utils";

import { QUIET_LINK, QuietArrow } from "./NextHubHeader";

/**
 * Тупик старта: у агентов роли правил ещё нет (куратор Европы, ОАЭ, Турции), поручать некому, и вопроса «Что поручить
 * агентам?» не задаём. Заголовок — «ИИ-агенты», дальше что случилось и чей ход: правила пишет администратор — ему ссылка
 * «Написать правила» (первого из таких агентов; в просмотре роли её нет). Остальным остаются «Все агенты» в верхней строке.
 */
export function NextHubUnset({ rulesHref }: Readonly<{ rulesHref: string | null }>) {
  return (
    <div className="flex flex-col items-center text-center" data-testid="v3-aia-unset">
      <h1 className="t-page-title text-center text-fg">ИИ-агенты</h1>
      <p className="mt-2 max-w-[27.5rem] text-balance t-body-compact text-fg-2">
        <span className="block">Для вашего направления агент ещё не настроен.</span>{" "}
        <span className="block">Правила пишет администратор.</span>
      </p>
      {rulesHref ? <Link href={rulesHref} data-testid="v3-aia-rules-link" className={cn(QUIET_LINK, "mt-1 t-label text-fg")}>Написать правила<QuietArrow /></Link> : null}
    </div>
  );
}
