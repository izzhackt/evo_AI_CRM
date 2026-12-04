"use client";

import { PlusIcon } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { DataTable, DetailSheet, EmptyState, WidgetCard } from "@/components/kit";
import { GuardedBody, useSheetGuard } from "@/components/staff/admin-next/SheetGuard";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import { CompanyFactForm, CompanyFactRetire } from "@/components/staff/settings/CompanyFactForm";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { companyFactDateLabel, type CompanyFact, type CompanyFactsRead } from "@/lib/ai-agents/company-facts";
import { companyFactTopicTitle, companyFactWords } from "@/lib/v3/wording";
import { buildColumns, unavailableLine } from "./company-fact-columns";

/**
 * «Факты» («мозг компании», миграции 381 и 396): таблица проверенных фактов. Срока годности нет (решение владельца 04.12.2026): факт
 * действует, пока его не изменят или не снимут. Тема словами, ключ мелко в одну строку (полностью — в подсказке) и «Кому» значком под
 * ней; текст; источник (только в блоке от 60rem); «Проверено» — дата и кто. Блок таблицы на странице настроек не шире ~60rem, поэтому
 * «Кому» не отдельная колонка. «Проверено» и «Изменить»
 * в строке, «Добавить факт» и «Снять» в панели. Агенты видят только действующие непросроченные факты. В режиме только чтения кнопок
 * записи нет. Несохранённую правку панель не выбрасывает молча (`useSheetGuard`).
 */
export function CompanyFactsNext({ read, readOnly }: Readonly<{ read: CompanyFactsRead; readOnly: boolean }>) {
  const [showRetired, setShowRetired] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [locked, setLocked] = useState(false);
  const onLockedChange = useCallback((value: boolean) => setLocked(value), []);
  const guard = useSheetGuard();
  const data = read.status === "available" ? read.data : null;
  const canEdit = Boolean(data?.canManage) && !readOnly;
  const onEdit = useCallback((fact: CompanyFact) => setOpenId(fact.id), []);
  const columns = useMemo(() => buildColumns(canEdit, onEdit), [canEdit, onEdit]);
  const visible = useMemo(() => (data?.facts ?? []).filter((fact) => (fact.status === "retired" ? showRetired : fact.status === "active")), [data, showRetired]);

  if (read.status !== "available" || !data) {
    return (
      <WidgetCard headingLevel={3} title={companyFactWords.title} bodyClassName="grid gap-3">
        <p role="alert" className="t-body-compact text-fg">{unavailableLine(read.status === "available" ? "unavailable" : read.status)}</p>
        {read.status === "unavailable" ? <div><Button variant="outline" asChild><a href="/settings?section=facts">{companyFactWords.refresh}</a></Button></div> : null}
      </WidgetCard>
    );
  }
  const open = data.facts.find((fact) => fact.id === openId) ?? null;
  const retiredCount = data.facts.filter((fact) => fact.status === "retired").length;
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-settings-company-facts">
      <p className="max-w-prose t-body-compact text-fg-2">{companyFactWords.intro}</p>
      {data.truncated ? <p role="status" className="t-meta text-fg-3">{companyFactWords.truncated}</p> : null}
      {!data.canManage ? <p className="t-meta text-fg-3">{companyFactWords.readOnly}</p> : null}
      <DataTable
        label={companyFactWords.list}
        data={visible}
        columns={columns}
        getRowId={(fact) => fact.id}
        getRowLabel={(fact) => companyFactTopicTitle(fact.topic)}
        onRowClick={canEdit ? (fact) => { if (fact.status === "active") setOpenId(fact.id); } : undefined}
        searchPlaceholder={companyFactWords.search}
        columnMenu={false}
        pageSize={25}
        toolbar={retiredCount || canEdit ? (
          <>
            {retiredCount ? (
              <label className="flex min-h-11 items-center gap-2 t-label text-fg-2">
                <Checkbox checked={showRetired} onCheckedChange={(value) => setShowRetired(value === true)} />{companyFactWords.showRetired} · {retiredCount}
              </label>
            ) : null}
            {canEdit ? <Button className="ms-auto" onClick={() => setCreating(true)}><PlusIcon aria-hidden="true" />{companyFactWords.add}</Button> : null}
          </>
        ) : undefined}
        empty={<EmptyState title={companyFactWords.empty} />}
      />
      <DetailSheet
        onEscapeKeyDown={sheetEscape}
        open={open !== null}
        onOpenChange={(next) => { if (!next && guard.allowClose(locked)) setOpenId(null); }}
        title={open ? companyFactTopicTitle(open.topic) : companyFactWords.edit}
        description={open ? `${companyFactWords.verifiedAt} ${companyFactDateLabel(open.verifiedAt)}` : undefined}
      >
        <GuardedBody guard={guard}>
          {open ? (
            <div className="grid gap-6">
              <CompanyFactForm key={open.id} fact={open} onDone={() => setOpenId(null)} onLockedChange={onLockedChange} />
              <CompanyFactRetire key={`retire-${open.id}`} fact={open} onDone={() => setOpenId(null)} onLockedChange={onLockedChange} />
            </div>
          ) : null}
        </GuardedBody>
      </DetailSheet>
      <DetailSheet
        onEscapeKeyDown={sheetEscape}
        open={creating}
        onOpenChange={(next) => { if (!next && guard.allowClose(locked)) setCreating(false); }}
        title={companyFactWords.add}
      >
        <GuardedBody guard={guard}>
          {creating ? <CompanyFactForm fact={null} onDone={() => setCreating(false)} onLockedChange={onLockedChange} /> : null}
        </GuardedBody>
      </DetailSheet>
    </div>
  );
}
