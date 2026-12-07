import { useCallback, useRef, useState } from "react";

import type { KnowledgeFile } from "../../FileManager";

export type StudentFilesLoader = (caseId: string) => Promise<
  | Readonly<{ status: "ok"; files: readonly KnowledgeFile[] }>
  | Readonly<{ status: "forbidden" | "unavailable" }>
>;

export type StudentFolderState = "loading" | "loaded" | "failed";

export const STUDENT_FOLDER_PREFIX = "student-";

/**
 * Файлы папок студентов: читаются, когда папку открыли (по одному делу), и копятся здесь.
 * Повторное открытие уже загруженной папки не читает заново; после сбоя можно повторить.
 */
export function useStudentFolderFiles(loader: StudentFilesLoader | undefined) {
  const [files, setFiles] = useState<readonly KnowledgeFile[]>([]);
  const [states, setStates] = useState<Readonly<Record<string, StudentFolderState>>>({});
  const started = useRef(new Set<string>());
  const load = useCallback((folderId: string) => {
    if (!loader || !folderId.startsWith(STUDENT_FOLDER_PREFIX) || started.current.has(folderId)) return;
    started.current.add(folderId);
    setStates((old) => ({ ...old, [folderId]: "loading" }));
    const done = (state: StudentFolderState, loaded: readonly KnowledgeFile[] = []) => {
      if (state === "failed") started.current.delete(folderId);
      setStates((old) => ({ ...old, [folderId]: state }));
      if (loaded.length > 0) setFiles((old) => [...old.filter((file) => file.folderId !== folderId), ...loaded]);
    };
    loader(folderId.slice(STUDENT_FOLDER_PREFIX.length))
      .then((result) => (result.status === "ok" ? done("loaded", result.files) : done("failed")))
      .catch(() => done("failed"));
  }, [loader]);
  return { files, states, load };
}
