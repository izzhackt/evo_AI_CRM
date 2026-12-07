"use client";

import { useId, useRef } from "react";

import { Icon } from "@/components/icons";
import { TopLayerMenu } from "@/components/staff/board/TopLayerMenu";
import { MENU_ITEM } from "@/components/staff/closure/Closure";
import { btnCls } from "@/components/ui";

import { AddStudentDrawer, type AddStudentCuratorChoice, type AddStudentDrawerHandle } from "./AddStudentDrawer";
import { AddStudentFromLead } from "./AddStudentFromLead";

/**
 * «Добавить студента» на «Воронке поступления» (решение владельца 08.12.2026): кнопка сначала даёт выбор —
 * «Из лидов» (дело из открытого лида продаж, миграция 410) или «Новый студент» (прежняя форма, миграция 281).
 * Обе панели закрываются с фокусом на эту кнопку.
 */
export function AddStudent({ curator }: Readonly<{ curator: AddStudentCuratorChoice }>) {
  const triggerId = `add-student-${useId().replace(/[^a-zA-Z0-9_-]/gu, "")}`;
  const fromLead = useRef<AddStudentDrawerHandle>(null);
  const fresh = useRef<AddStudentDrawerHandle>(null);
  const triggerProps = { id: triggerId, "aria-haspopup": "menu" as const, "data-testid": "v3-admissions-add-student" };
  return <>
    <TopLayerMenu
      label="Добавить студента"
      trigger={<><Icon name="plus" size={18} />Добавить студента</>}
      triggerClassName={btnCls}
      triggerProps={triggerProps}
      menuClassName="w-64 max-w-[calc(100vw-2rem)] rounded-ctl border border-border bg-surface p-1 shadow-evo-lg"
      testId="v3-admissions-add-student-menu"
    >
      {(close) => <>
        <button type="button" className={MENU_ITEM} onClick={() => { close(); fromLead.current?.open(); }}>Из лидов</button>
        <button type="button" className={MENU_ITEM} onClick={() => { close(); fresh.current?.open(); }}>Новый студент</button>
      </>}
    </TopLayerMenu>
    <AddStudentFromLead curator={curator} handle={fromLead} returnFocusId={triggerId} />
    <AddStudentDrawer curator={curator} handle={fresh} returnFocusId={triggerId} />
  </>;
}
