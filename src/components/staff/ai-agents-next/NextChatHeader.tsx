"use client";

import Link from "next/link";
import { useRef, type ReactNode } from "react";
import { ChevronDownIcon, EllipsisIcon, MenuIcon, PanelsTopLeftIcon, SquarePenIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const ICON_BUTTON = "text-fg-2 active:scale-100 data-[state=open]:bg-surface-2 data-[state=open]:text-fg";

/**
 * Меню разговора: «Страница агента» (его «Обзор») и «Новый чат», если открыт разговор. Один набор пунктов на оба экрана.
 * После «Нового чата» фокус остаётся в поле нового чата (его ставит сам чат), а не возвращается на кнопку меню.
 */
function ChatMenu({ trigger, pageHref, onNew, align }: Readonly<{ trigger: ReactNode; pageHref: string; onNew: (() => void) | null; align: "end" | "center" }>) {
  const toField = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align} sideOffset={8} className="w-52 p-1.5"
        onCloseAutoFocus={(event) => { if (toField.current) { toField.current = false; event.preventDefault(); } }}
      >
        <DropdownMenuItem asChild className="gap-2.5 t-label">
          <Link href={pageHref} data-testid="v3-aia-agent-page-link"><PanelsTopLeftIcon aria-hidden="true" className="size-[18px] text-fg-2" />Страница агента</Link>
        </DropdownMenuItem>
        {onNew ? (
          <DropdownMenuItem className="gap-2.5 t-label" onSelect={() => { toField.current = true; onNew(); }} data-testid="v3-aia-menu-new">
            <SquarePenIcon aria-hidden="true" className="size-[18px] text-fg-2" />Новый чат
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Шапка чата (холст «Чат C v2»). Компьютер: название разговора (единственный h1) и «⋯» с «Страницей агента» и «Новым чатом»;
 * у нового чата названия нет — h1 стоит в пустом чате (имя агента), шапка прозрачная над фоном. Телефон: «≡» открывает лист
 * разговоров, по центру название и имя агента (нажатие — то же меню), справа «Новый чат».
 */
export function NextChatHeader({ title, agentTitle, pageHref, locked, onNew, onSheet, sheetTriggerId }: Readonly<{
  /** Название открытого разговора (первое сообщение); null — новый чат. */
  title: string | null;
  agentTitle: string;
  pageHref: string;
  locked: boolean;
  onNew: () => void;
  onSheet: () => void;
  /** «≡»: лист разговоров возвращает ей фокус, когда закрывается. */
  sheetTriggerId: string;
}>) {
  // Телефон: нажимается весь блок названия (прозрачная кнопка поверх него), меню встаёт под ним по центру; шеврон — рисунок.
  const titleMenu = (
    <Button
      type="button" variant="ghost" aria-label="Меню разговора"
      className="absolute inset-0 size-auto min-w-0 rounded-ctl border-0 p-0 hover:bg-surface-2 active:scale-100 aria-expanded:bg-surface-2 md:hidden"
      data-testid="v3-aia-title-menu"
    />
  );
  const newFromMenu = title && !locked ? onNew : null;
  return (
    <header
      className={cn(
        "relative z-10 grid h-14 shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-x-2 border-b border-border bg-surface px-1.5 md:flex md:h-[3.75rem] md:justify-between md:gap-4 md:ps-6 md:pe-2",
        title ? null : "md:border-transparent md:bg-transparent",
      )}
      data-testid="v3-aia-chat-header"
    >
      <Button type="button" variant="ghost" size="icon" id={sheetTriggerId} onClick={onSheet} aria-haspopup="dialog" className={cn(ICON_BUTTON, "text-fg md:hidden")} aria-label="Разговоры с агентом" data-testid="v3-aia-conversations-open">
        <MenuIcon aria-hidden="true" className="size-[22px]" />
      </Button>
      <div className="relative flex min-h-11 min-w-0 flex-col items-center justify-center px-2.5 md:min-h-0 md:items-start md:p-0">
        <ChatMenu trigger={titleMenu} pageHref={pageHref} onNew={newFromMenu} align="center" />
        <div className={cn("pointer-events-none relative flex min-w-0 max-w-full items-center gap-0.5 md:pointer-events-auto", title ? null : "md:hidden")}>
          {title
            ? <h1 className="min-w-0 truncate t-page-title text-fg" data-testid="v3-aia-chat-title">{title}</h1>
            : <p className="min-w-0 truncate t-section text-fg">{locked ? agentTitle : "Новый чат"}</p>}
          <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3 md:hidden" strokeWidth={2} />
        </div>
        {title || !locked ? <p className="pointer-events-none relative max-w-full truncate t-caption text-fg-3 md:hidden"><span className="sr-only">Агент: </span>{agentTitle}</p> : null}
      </div>
      <span className="max-md:hidden">
        <ChatMenu
          trigger={<Button type="button" variant="ghost" size="icon" className={ICON_BUTTON} aria-label="Ещё" data-testid="v3-aia-more"><EllipsisIcon aria-hidden="true" className="size-5" /></Button>}
          pageHref={pageHref}
          onNew={newFromMenu}
          align="end"
        />
      </span>
      {locked ? <span className="md:hidden" /> : (
        <Button type="button" variant="ghost" size="icon" onClick={onNew} className={cn(ICON_BUTTON, "text-fg md:hidden")} aria-label="Новый чат" data-testid="v3-aia-new-compact">
          <SquarePenIcon aria-hidden="true" className="size-[21px]" />
        </Button>
      )}
    </header>
  );
}
