"use client";

import Link from "next/link";
import { ChevronRightIcon, EyeIcon, RefreshCwIcon, RotateCwIcon, Trash2Icon, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { AiActionForm } from "@/components/staff/ai-agent/AiActionForm";
import { AI_OUTLINE_BUTTON } from "@/components/staff/ai-agent-next/ai-buttons";
import { LIVE } from "@/components/staff/ai-agent-next/ai-document-model";
import type { AiDocumentRequestIds } from "@/components/staff/ai-agent-next/ai-agent-next-types";
import { Button } from "@/components/ui/button";
import { confirmAiDocumentCompanyAction, deleteAiDocumentAction, retryAiDocumentAction } from "@/lib/platform-ai-agent-actions";
import { AI_PERSONAL_DOCUMENT_CODE, aiAgentHref, documentStatus, type AiDocument } from "@/lib/v3/ai-agent";
import { cn } from "@/lib/utils";

/** Знак, что сделать и строкой ниже — что после этого будет. */
function Words({ icon: Icon, name, then, danger = false }: Readonly<{ icon: LucideIcon; name: string; then: ReactNode; danger?: boolean }>) {
  return (
    <>
      <Icon className={cn("mt-0.5 size-5 shrink-0", danger ? "text-danger" : "text-fg-2")} strokeWidth={1.75} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className={cn("block t-item", danger ? "text-danger" : "text-fg")}>{name}</span>
        <span className="block t-body-compact font-normal text-fg-2">{then}</span>
      </span>
    </>
  );
}
const STEP = "flex w-full items-start gap-3 rounded-ctl px-3 py-3 text-left";
const PRESS = `${STEP} hover:bg-surface-2`;
const Arrow = () => <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-fg-3" aria-hidden="true" />;

const fieldsOf = (file: AiDocument) => ({ document_id: file.id, expected_version: String(file.rowVersion) });

/**
 * Прочитать не вышло — сам файл или его новую версию (`renewed`): повторить, а похожий на документ клиента — только осознанно.
 * Непрочитанную новую версию можно убрать: пока она есть, другую не загрузить.
 */
function Unread({ file, renewed = false, requestIds: { retry, company, remove } }: Readonly<{ file: AiDocument; renewed?: boolean; requestIds: AiDocumentRequestIds }>) {
  const personal = file.errorCode === AI_PERSONAL_DOCUMENT_CODE;
  const again = (personal ? company : retry)[file.id];
  const subject = renewed ? "Новая версия" : "Файл";
  const shared = { fields: fieldsOf(file), buttonClassName: AI_OUTLINE_BUTTON };
  return (
    <li className={cn(STEP, "flex-wrap")}>
      {personal
        ? <Words icon={RotateCwIcon} name={renewed ? "Новая версия похожа на документ клиента" : "Похоже на документ клиента"} then="В тексте есть признаки паспорта, ПИН или аттестата. Такие файлы агенту не загружают." />
        : <Words icon={RotateCwIcon} name={renewed ? "Новая версия не прочиталась" : "Файл не прочитался"} then={renewed ? "Агент отвечает по прежней. Прочитайте ещё раз или удалите и загрузите другую." : "Агент его не знает. Можно прочитать ещё раз."} />}
      <div className={personal || renewed ? "flex basis-full flex-wrap gap-2 pl-8" : undefined}>
        {again && personal ? <AiActionForm {...shared} requestId={again} action={confirmAiDocumentCompanyAction} label="Это файл компании, продолжить" pendingLabel="Записываю…" messages={{ saved: `${subject} снова читается.` }} /> : null}
        {again && !personal ? <AiActionForm {...shared} requestId={again} action={retryAiDocumentAction} label="Повторить" pendingLabel="Повторяю…" messages={{ saved: `${subject} снова в очереди.` }} /> : null}
        {renewed && remove[file.id] ? <AiActionForm {...shared} requestId={remove[file.id]!} action={deleteAiDocumentAction} label="Удалить новую версию" pendingLabel="Удаляю…" messages={{ saved: "Новая версия удалена.", conflict: "Файл уже изменился. Обновите страницу." }} /> : null}
      </div>
    </li>
  );
}

/** Действия с файлом. Удаление — навсегда и у всех, поэтому переспрашивает и напоминает про переключатель. */
export function BrainFileActions({ document, successor, requestIds }: Readonly<{ document: AiDocument; successor: AiDocument | null; requestIds: AiDocumentRequestIds }>) {
  const [removing, setRemoving] = useState(false);
  const remove = requestIds.remove[document.id];
  return (
    <section aria-label="Что сделать с файлом" data-testid="v3-aia-brain-actions">
      <h3 className="t-item text-fg">Что сделать с файлом</h3>
      <ul className="-mx-3 mt-1">
        {document.status === "failed" ? <Unread file={document} requestIds={requestIds} /> : null}
        {successor?.status === "failed" ? <Unread file={successor} renewed requestIds={requestIds} /> : null}
        <li><Link href={aiAgentHref("documents", { document: document.id })} className={PRESS}><Words icon={EyeIcon} name="Открыть файл" then="Посмотреть его страницы и текст." /><Arrow /></Link></li>
        {successor && successor.status !== "failed" ? (
          <li className={STEP}><Words icon={RefreshCwIcon} name="Новая версия загружена" then={`${documentStatus(successor).label}. Пока она не готова, агент отвечает по прежней.`} /></li>
        ) : !successor && document.source === "upload" && LIVE.has(document.status) ? (
          <li><Link href={aiAgentHref("documents", { replace: document.id })} className={PRESS}><Words icon={RefreshCwIcon} name="Заменить новой версией" then="Агент перейдёт на новый файл, когда прочитает его." /><Arrow /></Link></li>
        ) : null}
        {remove ? (
          <li>
            {removing ? (
              <div role="group" aria-label="Подтверждение удаления" className="grid gap-3 rounded-ctl bg-surface-2 p-3">
                <p className="t-body-compact text-fg">Удалить «{document.title}» у всех агентов? Вернуть файл будет нельзя.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <AiActionForm requestId={remove} action={deleteAiDocumentAction} fields={fieldsOf(document)} label="Да, удалить" pendingLabel="Удаляю…" buttonClassName={AI_OUTLINE_BUTTON} messages={{ saved: "Файл удалён.", conflict: "Файл уже изменился. Обновите страницу." }} />
                  <Button variant="outline" onClick={() => setRemoving(false)}>Отмена</Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="ghost" onClick={() => setRemoving(true)} className={cn(PRESS, "h-auto justify-start whitespace-normal border-0 active:scale-100")}><Words icon={Trash2Icon} name="Удалить у всех агентов" then="Навсегда. Чтобы просто скрыть, выключите переключатель выше." danger /><Arrow /></Button>
            )}
          </li>
        ) : null}
      </ul>
    </section>
  );
}
