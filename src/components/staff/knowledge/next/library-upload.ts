import type { KnowledgeArea, KnowledgeItem } from "@/lib/knowledge-library-contract";

import { createFromSource, knowledgeSourceKey, uploadKnowledgeFile } from "../client";

/**
 * Загрузка выбранных файлов или целой папки в открытую папку базы: вложенные папки берутся готовые или создаются, файл уходит частями.
 * Повторный выбор тех же файлов продолжает начатое (`sourceKey`, части файла). Говорит, сколько файлов легло в корень раздела без папки.
 */
export async function uploadIntoFolder({ files, area, parentId, caseId, folders, onProgress }: Readonly<{
  files: readonly File[];
  area: KnowledgeArea;
  parentId: string | null;
  caseId: string | null;
  folders: readonly KnowledgeItem[];
  onProgress: (text: string) => void;
}>): Promise<number> {
  const made = new Map<string, string>();
  let loose = 0;
  for (const [index, file] of files.entries()) {
    let destination = parentId;
    let relative = "";
    for (const part of (file.webkitRelativePath || file.name).split("/").slice(0, -1)) {
      relative += `/${part}`;
      if (!made.has(relative)) {
        const existing = folders.find((item) => item.area === area && item.parent_id === destination && item.title === part);
        const folder = existing ?? await createFromSource({ op: "create", kind: "folder", area, parentId: destination, title: part, sourceKey: knowledgeSourceKey(["folder", area, destination, part]), caseId });
        made.set(relative, folder.id);
      }
      destination = made.get(relative)!;
    }
    const which = files.length > 1 ? `${index + 1} из ${files.length} · ` : "";
    await uploadKnowledgeFile(file, area, destination, (done, total) => onProgress(`${which}${file.name} · ${total ? Math.round(done / total * 100) : 100}%`), caseId);
    if (!destination) loose += 1;
  }
  return loose;
}
