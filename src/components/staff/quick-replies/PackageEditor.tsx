"use client";

import { useRef, useState } from "react";

import { GuardedBody, useSheetGuard } from "@/components/staff/admin-next/SheetGuard";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { AiAutoPackage } from "@/lib/v3/ai-auto-packages";
import { QUICK_REPLY_BODY_LIMIT } from "@/lib/v3/quick-replies";
import { QUICK_REPLY_TITLE_LIMIT } from "@/lib/v3/quick-replies-editor";
import { quickReplyPackageProblem, type QuickReplyPackage } from "@/lib/v3/quick-reply-packages";
import { AutoAnswerRow } from "./AutoAnswerRow";
import { PackageFileList } from "./PackageFileList";
import { usePackageDraft } from "./usePackageDraft";

/**
 * Один пакет: название, текст и файлы. Администратор меняет общий пакет; у сотрудника продаж правка общего сохраняется как
 * его копия. «Убрать» спрашивает второй раз.
 */
export function PackageEditor({ pack, night = null, stale = false, canEditShared, onClose }: Readonly<{
  pack: QuickReplyPackage | null;
  /** Отметка «для автоответа» этого пакета; только администратору. */
  night?: AiAutoPackage | null;
  /** Пакет изменили, пока окно открыто: показано прежнее. */
  stale?: boolean;
  canEditShared: boolean;
  onClose: () => void;
}>) {
  const draft = usePackageDraft(pack, onClose);
  const [removing, setRemoving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const guard = useSheetGuard();
  // Перетаскивание и «убрать файл» не шлют `change`: охране панели о правке говорит сам редактор.
  const touch = () => { if (form.current) guard.touch(form.current); };
  const kept = draft.files.filter((file) => file.state !== "failed");
  const problem = kept.length < draft.files.length ? "Сначала уберите файлы с ошибкой." : quickReplyPackageProblem({ ...draft, files: kept });
  // Пока названия или содержимого нет, кнопка просто ждёт; остальное, что мешает сохранить, говорится словами.
  const shown = draft.title.trim() !== "" && (draft.body.trim() !== "" || draft.files.length > 0) ? problem : null;
  const blocked = draft.busy || draft.uploading;
  const shared = pack?.source === "shared";

  return (
    <Sheet open onOpenChange={(open) => { if (!open && guard.allowClose(blocked)) onClose(); }}>
      <SheetContent aria-describedby={undefined} onEscapeKeyDown={sheetEscape}>
        {/* tabIndex: сюда `sheetEscape` уводит курсор из поля первой Esc. */}
        <SheetHeader><SheetTitle tabIndex={-1}>{pack ? "Пакет" : "Новый пакет"}</SheetTitle></SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4"><GuardedBody guard={guard}>
          <form ref={form} id="quick-reply-package" onSubmit={(event) => { event.preventDefault(); if (!problem && !blocked && !draft.unchanged) void draft.save(); }}>
          <fieldset disabled={draft.busy} className="grid min-w-0 gap-4">
            <label className="block t-label text-fg">Название
              <Input value={draft.title} maxLength={QUICK_REPLY_TITLE_LIMIT} className="mt-1" placeholder="Например, университет и город"
                onChange={(event) => draft.setTitle(event.target.value)} />
            </label>
            <label className="block t-label text-fg">Текст
              <Textarea value={draft.body} rows={8} maxLength={QUICK_REPLY_BODY_LIMIT} className="mt-1" onChange={(event) => draft.setBody(event.target.value)} />
            </label>
            <PackageFileList files={draft.files}
              onAdd={(files) => { if (!draft.busy) { touch(); void draft.add(files); } }}
              onDrop={(key) => { touch(); draft.drop(key); }} />
            {draft.error || shown ? <p role="alert" className="t-body text-danger">{draft.error ?? shown}</p> : null}
          </fieldset>
          </form>
        </GuardedBody>
          {night && pack && shared ? <AutoAnswerRow packageId={pack.id} item={night} stale={stale} unsaved={!draft.unchanged || draft.uploading} /> : null}
        </div>
        <SheetFooter>
          {pack ? (
            <Button type="button" variant="destructive" disabled={blocked} className="sm:mr-auto"
              onClick={() => { if (removing) void draft.remove(); else setRemoving(true); }}>
              {removing ? (canEditShared ? "Убрать у всех?" : "Точно убрать?") : canEditShared ? "Убрать" : "Убрать у меня"}
            </Button>
          ) : null}
          {pack?.source === "changed" ? (
            <Button type="button" variant="outline" disabled={blocked} onClick={() => { if (restoring) void draft.restore(); else setRestoring(true); }}>
              {restoring ? "Удалить мою версию?" : "Вернуть общий"}
            </Button>
          ) : null}
          <Button type="submit" form="quick-reply-package" disabled={blocked || problem !== null || draft.unchanged}>
            {draft.busy ? "Сохраняем…" : shared && !canEditShared ? "Сохранить у себя" : "Сохранить"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
