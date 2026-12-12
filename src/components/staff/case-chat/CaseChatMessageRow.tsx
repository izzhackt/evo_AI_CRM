import { Icon } from "@/components/icons";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { PLATFORM_ORGANIZATION_TIMEZONE } from "@/lib/platform-organization-time";
import type { CaseChatMessage } from "@/lib/platform-case-chat-contract";
import { chatTime } from "@/lib/v3/whatsapp-chat";

import { CaseChatAttachment } from "./CaseChatAttachment";

const FINE_POINTER = "[@media(hover:hover)_and_(pointer:fine)]";

/**
 * Сообщение ленты — та же грамматика, что у чата WhatsApp и «Командного чата»: чужое — белый лист с волосяной рамкой слева,
 * наше — нейтральное «выбрано» справа (не красное). Время стоит в конце текста, справа на последней строке (не помещается —
 * строкой ниже); у сообщения без текста — под вложением. Автор — коротким именем («Айгерим С.»), полное имя — в подсказке;
 * у нашего сообщения автора нет, для читалки — «Вы». «Ответить с цитатой» — знак у угла: мышью проявляется при наведении и
 * фокусе, на сенсорном экране виден всегда (время сдвинуто на его ширину).
 */
export function CaseChatMessageRow({
  message, own, caseId, documentsAwaitCurator, onReply,
}: Readonly<{ message: CaseChatMessage; own: boolean; caseId: string; documentsAwaitCurator: boolean; onReply: (message: CaseChatMessage) => void }>) {
  const meta = (
    <span className={`float-right ms-3 mt-1 inline-flex items-baseline whitespace-nowrap t-meta text-fg-3 me-9 ${FINE_POINTER}:me-0`}>
      <time dateTime={message.createdAt} className="tabular-nums"
        title={new Date(message.createdAt).toLocaleString("ru-RU", { dateStyle: "long", timeStyle: "short", timeZone: PLATFORM_ORGANIZATION_TIMEZONE })}>
        {chatTime(message.createdAt)}
      </time>
    </span>
  );
  return (
    <div className={`group flex py-0.5 ${own ? "justify-end" : "justify-start"}`} id={`case-message-${message.id}`}>
      <div className={`relative min-w-0 max-w-[min(36rem,85%)] rounded-ctl px-3 py-1.5 ${own ? "bg-accent-weak" : "border border-border bg-surface"}`}>
        {own ? <span className="sr-only">Вы. </span> : <p className="t-meta font-medium text-fg-2" title={message.authorName}>{shortPersonName(message.authorName)}</p>}
        {message.quotedPreview ? (
          <p className="mt-1 truncate border-s-2 border-border ps-2 t-meta text-fg-3">
            {shortPersonName(message.quotedPreview.authorName)}: {message.quotedPreview.bodyPreview}
          </p>
        ) : null}
        {message.body ? <p className="whitespace-pre-wrap break-words t-body-compact text-fg">{message.body}{meta}</p> : null}
        {/* На сенсорном экране знак цитаты виден всегда и стоит в углу: карточка вложения уступает ему место, как время. */}
        {message.attachmentKind ? (
          <div className={`me-9 ${FINE_POINTER}:me-0`}>
            <CaseChatAttachment message={message} caseId={caseId} documentsAwaitCurator={documentsAwaitCurator} />
          </div>
        ) : null}
        {message.body ? null : <p className="t-body-compact">{meta}</p>}
        <button type="button" aria-label="Ответить с цитатой" title="Ответить с цитатой" onClick={() => onReply(message)}
          className={`absolute bottom-0 right-0 inline-flex size-11 items-center justify-center rounded-nav text-fg-3 hover:text-fg focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${FINE_POINTER}:bottom-auto ${FINE_POINTER}:-top-4 ${FINE_POINTER}:right-1 ${FINE_POINTER}:opacity-0 ${FINE_POINTER}:group-hover:opacity-100 ${FINE_POINTER}:group-focus-within:opacity-100`}>
          <Icon name="quote" size={16} className="shrink-0" />
        </button>
      </div>
    </div>
  );
}
