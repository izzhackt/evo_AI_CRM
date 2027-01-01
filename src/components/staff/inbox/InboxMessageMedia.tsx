"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";

import {
  attachPlatformMessageMediaToCaseAction,
  type PlatformMediaAttachActionStatus,
} from "@/lib/platform-media-attach-actions";
import { v3InboxMediaPreviewKind, v3InboxMediaTitle, v3InboxMediaViewerKind } from "@/lib/v3/inbox-media-view";
import { InboxMediaPreview } from "./InboxMediaPreview";
import { InboxMediaViewer } from "./InboxMediaViewer";
import type {
  V3InboxMediaAttachmentContext,
  V3InboxMediaAttachmentSlot,
  V3InboxMessageMedia,
} from "@/lib/v3/inbox-media";
import { keepFormValues } from "@/components/staff/blocks/keep-form-values";

const ATTACH_STATUS_COPY: Readonly<
  Record<Exclude<PlatformMediaAttachActionStatus, "idle">, string>
> = Object.freeze({
  attached: "Вложение добавлено в дело студента.",
  invalid: "Не удалось проверить выбранное вложение или документ.",
  forbidden: "Недостаточно прав для добавления вложения в дело.",
  unsupported_media: "Этот формат нельзя добавить в дело студента.",
  request_conflict: "Запрос уже использован для другого вложения. Повторите действие.",
  stale: "Чеклист изменился. Обновляем доступные документы.",
  upload_in_progress: "Вложение уже добавляется. Дождитесь завершения.",
  reservation_expired: "Время операции истекло. Повторите действие.",
  rate_limited: "Слишком много операций. Попробуйте позже.",
  malware_detected: "Вложение отклонено проверкой безопасности.",
  unavailable: "Вложение или документ сейчас недоступны.",
});

/** Тип файла словом для сотрудника: «PDF», «Фото», «Word» — не «application/pdf». Неизвестный тип не показываем. */
function mediaTypeLabel(mimeType: string | null): string | null {
  if (!mimeType) return null;
  const type = mimeType.toLowerCase();
  if (type === "application/pdf") return "PDF";
  if (type.startsWith("image/")) return "Фото";
  if (type.startsWith("audio/")) return "Аудио";
  if (type.startsWith("video/")) return "Видео";
  if (type.includes("wordprocessingml") || type === "application/msword") return "Word";
  if (type.includes("spreadsheetml") || type === "application/vnd.ms-excel") return "Excel";
  if (type === "text/plain") return "Текст";
  return null;
}

const mediaActionCls =
  "inline-flex min-h-11 items-center rounded-nav px-1.5 -mx-1.5 t-label text-fg underline decoration-fg-3 underline-offset-2 hover:decoration-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="inline-flex min-h-11 items-center justify-center rounded-ctl border border-control-edge bg-surface px-3 t-label text-fg-2 hover:bg-surface-2 hover:text-fg disabled:cursor-wait disabled:border-border disabled:bg-surface-2 disabled:text-fg-3"
    >
      {pending ? "Добавляем…" : "В дело студента"}
    </button>
  );
}

export function MediaAttachmentForm({
  media,
  context,
  requestId,
}: Readonly<{
  media: V3InboxMessageMedia;
  context: V3InboxMediaAttachmentContext;
  requestId: string;
}>) {
  const router = useRouter();
  const [selection, setSelection] = useState({ requestId: "", slotId: "" });
  const [state, action] = useActionState(
    attachPlatformMessageMediaToCaseAction,
    Object.freeze({
      status: "idle" as const,
      requestId,
      documentVersionId: null,
    }),
  );
  // Выбор держится, пока сервер не выдал новый request_id: после успеха (второе нажатие не приложит файл ещё раз),
  // устаревшего списка или повторённого запроса документ выбирают заново.
  const selectedSlotId = selection.requestId === state.requestId ? selection.slotId : "";
  const selectedSlot = context.slots.find(
    (slot) => slot.documentSlotId === selectedSlotId,
  );

  useEffect(() => {
    if (state.status === "attached" || state.status === "stale") {
      router.refresh();
    }
  }, [router, state.status]);

  if (media.mediaId === null || !media.attachable) return null;

  return (
    <form
      ref={keepFormValues}
      action={action}
      className="mt-2 flex flex-col gap-2 border-t border-current/20 pt-2"
      aria-label={`Добавить ${media.fileName ?? "вложение"} в дело студента`}
    >
      <input type="hidden" name="conversation_id" value={context.conversationId} />
      <input type="hidden" name="communication_media_id" value={media.mediaId} />
      <input type="hidden" name="student_case_id" value={context.studentCaseId} />
      <input
        type="hidden"
        name="expected_version"
        value={selectedSlot?.expectedVersion ?? ""}
      />
      <input type="hidden" name="request_id" value={state.requestId} />

      <label className="t-label flex flex-col gap-1">
        <span>Документ в деле студента</span>
        <select
          name="document_slot_id"
          value={selectedSlotId}
          onChange={(event) => setSelection({ requestId: state.requestId, slotId: event.currentTarget.value })}
          className="min-h-11 w-full rounded-ctl border border-control-edge bg-surface px-2 t-body text-fg"
          required
        >
          <option value="">Выберите документ</option>
          {context.slots.map((slot: V3InboxMediaAttachmentSlot) => (
            <option key={slot.documentSlotId} value={slot.documentSlotId}>
              {slot.label}
            </option>
          ))}
        </select>
      </label>

      {selectedSlot ? <SubmitButton /> : null}
      {state.status !== "idle" ? (
        <p
          className="t-body-compact"
          role={state.status === "attached" ? "status" : "alert"}
        >
          {ATTACH_STATUS_COPY[state.status]}
        </p>
      ) : null}
    </form>
  );
}

export function InboxMessageMedia({
  items,
  inbound,
  attachmentContext,
}: Readonly<{
  items: readonly V3InboxMessageMedia[];
  inbound: boolean;
  attachmentContext: V3InboxMediaAttachmentContext | null;
}>) {
  if (items.length === 0) return null;

  return (
    <ul
      className="mt-2 flex flex-col gap-2"
      aria-label="Вложения к сообщению"
      data-testid="v3-inbox-message-media"
    >
      {items.map((item, index) => {
        const requestId = item.mediaId === null
          ? null
          : attachmentContext?.requestIdsByMediaId[item.mediaId] ?? null;
        // Наши пузыри с 06.10.2026 — светлое «выбрано» (`--accent-weak`), не
        // красная заливка: приглушённый текст один для обеих сторон.
        const statusTone = inbound ? "text-fg-3" : "text-fg-2";
        const title = v3InboxMediaTitle(item);
        const isVoice = v3InboxMediaPreviewKind(item) === "audio";
        const viewerKind = v3InboxMediaViewerKind(item);
        return (
          <li
            key={item.mediaId ?? `unavailable-media-${index}`}
            className={`min-w-0 ${isVoice ? "" : "border-t border-current/20 pt-2"}`}
          >
            <InboxMediaPreview item={item} />
            {title.showFileName ? <p className="t-item truncate">{title.text}</p> : null}
            {!isVoice && (mediaTypeLabel(item.mimeType) || item.fileSizeLabel) ? (
              <p className={`t-meta mt-0.5 ${statusTone}`}>
                {[mediaTypeLabel(item.mimeType), item.fileSizeLabel].filter(Boolean).join(" · ")}
              </p>
            ) : null}

            {isVoice && item.state === "available" ? null : item.state === "available" && item.previewHref && item.downloadHref ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-4">
                {viewerKind ? (
                  <InboxMediaViewer kind={viewerKind} href={item.previewHref} downloadHref={item.downloadHref} title={title.text}>
                    <button type="button" aria-label={`Открыть вложение ${title.text}`} className={mediaActionCls}>
                      Открыть
                    </button>
                  </InboxMediaViewer>
                ) : null}
                <a
                  href={item.downloadHref}
                  aria-label={`Скачать вложение ${title.text}`}
                  className={mediaActionCls}
                >
                  Скачать
                </a>
              </div>
            ) : (
              <p className={`t-body-compact mt-1 ${statusTone}`} role="status">
                {item.stateLabel}
              </p>
            )}

            {attachmentContext && requestId ? (
              <MediaAttachmentForm
                key={requestId}
                media={item}
                context={attachmentContext}
                requestId={requestId}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
