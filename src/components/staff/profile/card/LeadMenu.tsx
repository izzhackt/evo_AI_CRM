"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cabinetWords } from "@/lib/v3/cabinet-wording";
import { closureWords } from "@/lib/v3/wording";

import { TopLayerMenu } from "../../board/TopLayerMenu";
import { LeadMoreMenu } from "../LeadEditGroups";
import type { LeadNextSource } from "./lead-card-types";
import { LeadSheet } from "./LeadSheet";

const TRIGGER = "flex size-11 shrink-0 items-center justify-center rounded-ctl border border-control-edge bg-surface text-fg-2 hover:bg-surface-2 hover:text-fg";

/**
 * «⋯» у имени лида: редкое — «Портал студента», «Тестовый лид» и «Закрыть лид…». Переданный лид закрыть нельзя.
 * Регистрация, которая ждёт решения, не прячется: кнопка со словом состояния стоит рядом с «⋯».
 */
export function LeadMenu({ close, test, portal }: Readonly<{
  close: Readonly<{ leadId: string; name: string; expectedVersion: string }> | null;
  test: ReactNode;
  portal: LeadNextSource["portal"] | null;
}>) {
  const [portalOpen, setPortalOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const openPortal = (event: MouseEvent<HTMLButtonElement>) => {
    // Меню живёт в верхнем слое и перекрыло бы панель: сначала оно закрывается.
    event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover?.();
    setPortalOpen(true);
  };
  const item = portal ? (
    <button type="button" className="grid min-h-11 w-full content-center px-2 text-left hover:bg-surface-2" onClick={openPortal} data-testid="v3-lead-portal-open">
      <span className="t-body-compact text-fg">{cabinetWords.title}</span>
      <span className="t-meta text-fg-2">{portal.word}</span>
    </button>
  ) : null;
  const extra = item || test ? (
    <div className="border-b border-border pb-1">{item}{test ? <div className="px-2">{test}</div> : null}</div>
  ) : null;
  if (!close && !extra) return null;
  return (
    <div ref={anchor} className="contents">
      {portal?.tone === "warn" ? (
        <Button type="button" variant="outline" className="text-warn" onClick={() => setPortalOpen(true)} data-testid="v3-lead-portal-pending">
          {cabinetWords.headerTerm}: {portal.word}
        </Button>
      ) : null}
      {close ? (
        <LeadMoreMenu leadId={close.leadId} name={close.name} expectedVersion={close.expectedVersion} blockedReason={null} extra={extra} />
      ) : (
        <TopLayerMenu label={closureWords.more} trigger={<Icon name="more-horizontal" size={20} />} triggerClassName={TRIGGER}
          menuClassName="w-72 max-w-[calc(100vw-2rem)] rounded-ctl border border-border bg-surface p-1 shadow-evo-lg" testId="v3-lead-actions-menu">
          {() => extra}
        </TopLayerMenu>
      )}
      {portal ? (
        <LeadSheet title={cabinetWords.title} testId="v3-lead-portal" open={portalOpen} onOpenChange={setPortalOpen}
          onCloseAutoFocus={(event) => { event.preventDefault(); anchor.current?.querySelector<HTMLButtonElement>("button[popovertarget]")?.focus(); }}>
          {portal.content}
        </LeadSheet>
      ) : null}
    </div>
  );
}
