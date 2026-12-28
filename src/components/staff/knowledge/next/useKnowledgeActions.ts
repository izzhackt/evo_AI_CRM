"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useState } from "react";

import type { KnowledgeCommand, KnowledgeItem } from "@/lib/knowledge-library-contract";

import { plural } from "../../queue/bulk-run";
import { command, configureKnowledgeCommands, KnowledgeClientError } from "../client";
import type { KnowledgeAct } from "./library-actions";
import { MATERIALS } from "./library-model";
import { uploadIntoFolder } from "./library-upload";
import type { KnowledgeData } from "./useKnowledgeData";
import { useLibraryWindows } from "./useLibraryWindows";

type StateOp = "trash" | "restore" | "archive" | "unarchive";
const DONE: Readonly<Record<StateOp, string>> = { trash: "Перемещено в корзину", restore: "Восстановлено", archive: "Архивировано", unarchive: "Возвращено из архива" };
const BACK: Readonly<Partial<Record<StateOp, StateOp>>> = { trash: "restore", archive: "unarchive" };
/** Чужая правка: общие слова про редактор здесь не подходят — список уже перечитан, действие можно просто повторить. */
const reason = (cause: unknown, fallback: string) => (cause instanceof KnowledgeClientError && cause.code === "knowledge_version_conflict"
  ? "Материал изменился в другой вкладке. Список обновлён — повторите действие." : cause instanceof Error ? cause.message : fallback);
const isStateOp = (act: KnowledgeAct): act is StateOp => act in DONE;
const named = (items: readonly KnowledgeItem[]) => (items.length === 1 ? `«${items[0]!.title}»` : `${items.length} ${plural(items.length, MATERIALS)}`);

/**
 * Команды «Базы знаний»: корзина, архив и возврат, создать, переименовать, переместить, загрузить файлы и папки. Те же команды
 * (`expectedVersion`, `requestId` из `command`), что раньше. Обратная команда есть у корзины, архива, переноса и названия — там стоит
 * «Отменить». Ошибка команды (`failure`) живёт отдельно от ошибки чтения: список перечитывается, а причина остаётся на виду.
 */
export function useKnowledgeActions(data: KnowledgeData, commandScope: string) {
  useLayoutEffect(() => { configureKnowledgeCommands(commandScope); }, [commandScope]);
  const router = useRouter();
  const windows = useLibraryWindows();
  const { area, parentId, folders, selected, rows, reload, setSelected } = data;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState("");
  const [undo, setUndo] = useState<readonly KnowledgeCommand[]>([]);
  const [name, setName] = useState("");
  const [targetFolder, setTargetFolder] = useState("");
  const [madeFolder, setMadeFolder] = useState<string | null>(null);
  // Ушли в другое место — прошлое сообщение к нему не относится; идущая загрузка остаётся на виду.
  const [notedAt, setNotedAt] = useState(data.place);
  if (notedAt !== data.place) { setNotedAt(data.place); if (!busy) { setStatus(""); setFailure(""); setUndo([]); } }
  const chosen = [...folders.filter((folder) => selected.has(folder.id) && !rows.some((item) => item.id === folder.id)), ...rows.filter((item) => selected.has(item.id))];

  async function run(work: () => Promise<void>, fallback = "Действие не выполнено.") {
    setBusy(true); setStatus(""); setFailure(""); setUndo([]);
    try { await work(); } catch (cause) { setFailure(reason(cause, fallback)); } finally { setBusy(false); }
  }
  /** По одному материалу за раз; сделанное до ошибки остаётся сделанным, и о нём говорится вместе с «Отменить». */
  async function each(items: readonly KnowledgeItem[], words: string, forward: (item: KnowledgeItem) => KnowledgeCommand, back: ((item: KnowledgeItem) => KnowledgeCommand) | null) {
    const done: KnowledgeItem[] = [];
    const reverse: KnowledgeCommand[] = [];
    try {
      for (const item of items) {
        const saved = await command(forward(item));
        done.push(item);
        // Отменить можно только то, что вернулось с новой версией: обратная команда проверяет её.
        if (back && typeof saved?.version === "number") reverse.push({ ...back(item), id: item.id, expectedVersion: saved.version });
      }
    } finally {
      if (done.length) { setStatus(`${words}: ${named(done)}`); setUndo(reverse.length === done.length ? reverse : []); }
      // Окно, если оно открыто, остаётся при несделанном: повтор не трогает уже перемещённое.
      windows.setSubject(items.slice(done.length)); setSelected(new Set()); reload();
    }
  }
  const mutate = (op: StateOp, items: readonly KnowledgeItem[]) => run(() => each(items, DONE[op], (item) => ({ op, id: item.id, expectedVersion: item.version }), BACK[op] ? () => ({ op: BACK[op]! }) : null));
  const undoLast = () => run(async () => {
    try { for (const step of undo) await command(step); setStatus("Отменено"); } finally { reload(); }
  }, "Не удалось отменить.");
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const { current } = windows;
    // После отказа список уже перечитан: повтор идёт со свежей версией материала.
    const subject = windows.subject.map((item) => rows.find((row) => row.id === item.id) ?? folders.find((folder) => folder.id === item.id) ?? item);
    const title = name.trim();
    const target = targetFolder || null;
    void run(async () => {
      if (current === "folder" || current === "page") {
        const item = await command({ op: "create", area, parentId: target, kind: current, title, caseId: folders.find((folder) => folder.id === target)?.client_case_id ?? null });
        if (current === "page") router.push(data.href({ folder: target, item: item.id })); else { setMadeFolder(item.id); setStatus(`Папка создана: «${title}»`); }
        // Искали и решили создать — показываем место, где созданное лежит, а не прежние находки.
        data.setSearch(""); reload();
      } else if (current === "rename") await each(subject, "Переименовано", (item) => ({ op: "edit", id: item.id, expectedVersion: item.version, title }), (item) => ({ op: "edit", title: item.title }));
      else await each(subject, "Перемещено", (item) => ({ op: "move", id: item.id, expectedVersion: item.version, parentId: target }), (item) => ({ op: "move", parentId: item.parent_id }));
      windows.close();
    });
  }
  const upload = (files: FileList | null) => {
    if (!files?.length) return;
    data.setSearch("");
    void run(async () => {
      try {
        const loose = await uploadIntoFolder({ files: Array.from(files), area, parentId, caseId: folders.find((folder) => folder.id === parentId)?.client_case_id ?? null, folders, onProgress: setStatus });
        setStatus(loose ? "Файлы загружены в «Неразобранное»" : "Файлы загружены");
      } finally { reload(); }
    }, "Загрузка не завершена. Выберите файлы повторно, чтобы продолжить.");
  };
  return {
    busy, status, failure, canUndo: undo.length > 0, name, targetFolder, madeFolder, chosen, windows, setName, setTargetFolder, mutate, undoLast, submit, upload,
    /** Окно закрыли сами: причина прошлого отказа к списку уже не относится. */
    closeDialog: () => { setFailure(""); windows.close(); },
    dismiss: () => { setStatus(""); setFailure(""); setUndo([]); },
    create(kind: "folder" | "page", from: HTMLElement | null) { setFailure(""); setName(""); setTargetFolder(parentId ?? ""); windows.open(kind, from); },
    act(act: KnowledgeAct, items: readonly KnowledgeItem[], from: HTMLElement | null) {
      if (isStateOp(act)) { void mutate(act, items); return; }
      const [first] = items;
      if (act === "rename" && first?.kind === "secret") { router.push(data.href({ area: "secrets", folder: first.parent_id, item: first.id })); return; }
      setFailure(""); setName(act === "rename" ? first?.title ?? "" : ""); setTargetFolder("");
      windows.open(act, from, items);
    },
  };
}

export type KnowledgeActions = ReturnType<typeof useKnowledgeActions>;
