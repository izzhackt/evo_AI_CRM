"use client";

import { useEffect, useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { InboxMediaViewer } from "@/components/staff/inbox/InboxMediaViewer";
import { loadCaseChatDocumentAction } from "@/lib/platform-case-chat-document-actions";
import { UPLOAD_DOCUMENT_MIME_TYPES, UPLOAD_MAX_BYTES } from "@/lib/portal/upload-limits";
import { noteStaleDeployment } from "@/lib/stale-deployment";

import { CASE_CHAT_ATTACHMENT_CARD, CaseChatDocumentFallback } from "./CaseChatDocumentFallback";

type Opened = Readonly<{ kind: "pdf" | "image"; blobUrl: string; downloadHref: string; fileName: string }>;
type Phase = "idle" | "loading" | "failed";

/** Файл дела по месту документа: проверка права и версия — действием сервера, байты — прежним адресом скачивания версии. */
async function openCaseDocument(caseId: string, slotId: string): Promise<Opened | null> {
  const found = await loadCaseChatDocumentAction(caseId, slotId);
  if (found.status !== "ready") return null;
  const { target } = found;
  const downloadHref = `/api/v2/document-versions/${encodeURIComponent(target.versionId)}/download`;
  const response = await fetch(downloadHref, { cache: "no-store", credentials: "same-origin", referrerPolicy: "no-referrer" });
  if (!response.ok) return null;
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  if (!(UPLOAD_DOCUMENT_MIME_TYPES as readonly string[]).includes(mime)) return null;
  const blob = await response.blob();
  if (blob.size < 1 || blob.size > UPLOAD_MAX_BYTES) return null;
  return { kind: mime === "application/pdf" ? "pdf" : "image", blobUrl: URL.createObjectURL(blob), downloadHref, fileName: target.fileName };
}

/**
 * Вложение-документ сообщения: кнопка, которая открывает файл в том же окне просмотра, что в «WhatsApp» и «Командном чате».
 * Файл грузится по нажатию; не вышло (нет права, файл не готов, не PDF и не фото, сеть) — прежняя ссылка на вкладку «Документы».
 */
export function CaseChatDocumentAttachment({ caseId, slotId, label }: Readonly<{ caseId: string; slotId: string; label: string }>) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const mounted = useRef(true);
  const urlRef = useRef<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  async function start() {
    setPhase("loading");
    let result: Opened | null = null;
    try { result = await openCaseDocument(caseId, slotId); } catch (cause) { noteStaleDeployment(cause); }
    if (!mounted.current) {
      if (result) URL.revokeObjectURL(result.blobUrl);
      return;
    }
    if (!result) { setPhase("failed"); return; }
    urlRef.current = result.blobUrl;
    setOpened(result);
    setPhase("idle");
    setOpen(true);
  }

  if (phase === "failed") return <CaseChatDocumentFallback caseId={caseId} label={label} />;
  return (
    <InboxMediaViewer
      kind={opened?.kind ?? "pdf"} href={opened?.blobUrl ?? ""} downloadHref={opened?.downloadHref ?? null}
      title={opened?.fileName ?? label} open={open}
      onOpenChange={(next) => { if (next && !opened) void start(); else setOpen(next); }}
    >
      <button type="button" disabled={phase === "loading"} aria-busy={phase === "loading"} aria-label={`Открыть ${label}`}
        className={`${CASE_CHAT_ATTACHMENT_CARD} w-full text-left hover:bg-surface-2 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring`}>
        <Icon name="folder" size={16} className="shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
        {phase === "loading" ? <span className="shrink-0 t-meta text-fg-3">Открываем…</span> : null}
      </button>
    </InboxMediaViewer>
  );
}
