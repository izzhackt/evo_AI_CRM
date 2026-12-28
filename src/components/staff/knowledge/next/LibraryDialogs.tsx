"use client";

import { useState } from "react";

import type { KnowledgeItem } from "@/lib/knowledge-library-contract";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";

import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";
import { folderPathLabel, isInside } from "./library-model";

const DIALOGS = {
  folder: { title: "Новая папка", submit: "Создать папку", where: "Внутри папки" }, page: { title: "Новая страница", submit: "Создать страницу", where: "Папка" },
  rename: { title: "Переименовать", submit: "Сохранить", where: null }, move: { title: "Переместить", submit: "Переместить", where: "Куда" },
} as const;
type DialogKind = keyof typeof DIALOGS;
const kindOf = (value: string | null): DialogKind | null => (value !== null && value in DIALOGS ? value as DialogKind : null);

/** Окно «Новая папка / Новая страница / Переименовать / Переместить»: название и (кроме переименования) папка; у создания стоит открытая. */
export function LibraryDialogs({ data, actions, folderById }: Readonly<{ data: KnowledgeData; actions: KnowledgeActions; folderById: ReadonlyMap<string, KnowledgeItem> }>) {
  const { windows, busy, failure, name, targetFolder } = actions;
  const dialog = kindOf(windows.current);
  // Пока окно закрывается, его слова остаются на месте.
  const [shown, setShown] = useState<DialogKind>("folder");
  if (dialog && dialog !== shown) setShown(dialog);
  const { title, submit, where } = DIALOGS[shown];
  // Папку нельзя переместить в неё саму и в то, что внутри неё.
  const moving = new Set(shown === "move" ? windows.subject.map((item) => item.id) : []);
  const area = moving.size ? windows.subject[0]!.area : data.area;
  const places = !dialog ? [] : data.folders.filter((folder) => folder.area === area && !isInside(folder, moving, folderById))
    .map((folder) => ({ id: folder.id, label: folderPathLabel(folder, folderById) })).sort((a, b) => a.label.localeCompare(b.label, "ru"));
  return (
    <Dialog open={dialog !== null} onOpenChange={(next) => { if (!next) actions.closeDialog(); }}>
      <DialogContent aria-describedby={undefined} data-testid="knowledge-dialog" onCloseAutoFocus={(event) => { event.preventDefault(); windows.returnFocus(); }}>
        <form onSubmit={actions.submit} className="grid gap-4">
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          {shown === "move" ? null : (
            <div className="grid gap-1.5">
              <Label htmlFor="kb-name">Название</Label>
              <Input id="kb-name" autoFocus required maxLength={240} value={name} onChange={(event) => actions.setName(event.target.value)} />
            </div>
          )}
          {where ? (
            <div className="grid gap-1.5">
              <Label htmlFor="kb-target">{where}</Label>
              <NativeSelect id="kb-target" value={targetFolder} onChange={(event) => actions.setTargetFolder(event.target.value)}>
                <option value="">Без папки</option>
                {places.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </NativeSelect>
            </div>
          ) : null}
          {failure && dialog ? <p role="alert" className="t-body-compact text-danger">{failure}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={actions.closeDialog}>Отмена</Button>
            <button type="submit" className={QUEUE_CONFIRM} disabled={busy}>{busy ? "Сохраняется…" : submit}</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
