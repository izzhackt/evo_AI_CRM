"use client";

import { PanelRightCloseIcon, PanelRightOpenIcon, UserRoundIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

import { LeadPane, type LeadPaneModel } from "./LeadPane";
import { setLeadPaneCollapsed, setLeadPaneSheet, useLeadPaneCollapsed, useLeadPaneSheet } from "./lead-pane-state";

/** Колонка панели лида — только от 72 rem области содержимого (раскладка считает область, не окно). */
export const LEAD_PANE_COLUMN = "@6xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)_minmax(0,19rem)]";

/** Третья колонка рабочей области: открыта по умолчанию, сворачивается кнопкой в шапке чата; уже 72 rem её нет. */
export function LeadPaneAside({ model }: Readonly<{ model: LeadPaneModel }>) {
  const collapsed = useLeadPaneCollapsed();
  if (collapsed) return null;
  return (
    <aside aria-label="Лид" className="v3-lead-pane hidden min-h-0 min-w-0 flex-col border-s border-border bg-surface @6xl:flex" data-testid="v3-lead-pane-aside">
      <LeadPane model={model} header={(
        <div className="flex items-center justify-between gap-2 px-4 pt-2">
          <h2 className="t-section text-fg">Лид</h2>
          <Button type="button" variant="ghost" size="icon" onClick={() => setLeadPaneCollapsed(true)} title="Свернуть панель лида" data-testid="v3-lead-pane-collapse">
            <PanelRightCloseIcon aria-hidden="true" /><span className="sr-only">Свернуть панель лида</span>
          </Button>
        </div>
      )} />
    </aside>
  );
}

/**
 * Кнопка шапки чата. Шире 72 rem — сворачивает и возвращает колонку; уже — открывает панель листом справа («Лид»), на
 * телефоне во весь экран. Одна кнопка на каждую ширину, лишняя скрыта контейнерным правилом. Лист один на обе кнопки
 * открытия; узкая строка «Данные лида» под именем (`LeadPaneOpenLink`) не даёт четвёртому значку сжать имя на телефоне.
 */
export function LeadPaneToggle({ model }: Readonly<{ model: LeadPaneModel }>) {
  const collapsed = useLeadPaneCollapsed();
  const open = useLeadPaneSheet();
  return (
    <>
      <Button type="button" variant="ghost" size="icon" className="@max-6xl:hidden" aria-pressed={!collapsed}
        title={collapsed ? "Показать панель лида" : "Свернуть панель лида"} onClick={() => setLeadPaneCollapsed(!collapsed)} data-testid="v3-lead-pane-toggle">
        {collapsed ? <PanelRightOpenIcon aria-hidden="true" /> : <PanelRightCloseIcon aria-hidden="true" />}
        <span className="sr-only">Панель лида</span>
      </Button>
      <Button type="button" variant="outline" className="@max-2xl:hidden @6xl:hidden" onClick={() => setLeadPaneSheet(true)} title="Данные лида" data-testid="v3-lead-pane-open">
        <UserRoundIcon aria-hidden="true" />Лид
      </Button>
      <Sheet open={open} onOpenChange={setLeadPaneSheet}>
        <SheetContent side="right" className="v3-lead-pane sm:max-w-sm" data-testid="v3-lead-pane-sheet">
          <SheetHeader><SheetTitle>Лид</SheetTitle><SheetDescription className="sr-only">Контакт, сделка и файлы этого чата</SheetDescription></SheetHeader>
          <LeadPane model={model} />
        </SheetContent>
      </Sheet>
    </>
  );
}

/** Узкая шапка (телефон): «Данные лида» строкой под номером, а не ещё одним значком рядом с «Позвонить» и «Карточкой». */
export function LeadPaneOpenLink() {
  return (
    <button type="button" onClick={() => setLeadPaneSheet(true)} data-testid="v3-lead-pane-open"
      className="mt-0.5 inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 underline underline-offset-4 hover:text-fg @2xl:hidden">
      <UserRoundIcon aria-hidden="true" className="size-4" />Данные лида
    </button>
  );
}
