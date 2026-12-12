import Link from "next/link";

import { Icon } from "@/components/icons";
import type { CaseChatMessage } from "@/lib/platform-case-chat-contract";
import { caseDocumentsWords } from "@/lib/v3/wording";

import { CaseChatDocumentAttachment } from "./CaseChatDocumentAttachment";
import { CASE_CHAT_ATTACHMENT_CARD } from "./CaseChatDocumentFallback";

/**
 * Вложение сообщения: документ дела открывается в окне просмотра (PDF и фото; иначе — ссылка на «Документы»), задача —
 * ссылка. У дела без куратора вкладки «Документы» нет (`caseDocumentsAwaitCurator`, считает страница): метка и причина,
 * без открытия.
 */
export function CaseChatAttachment({ message, caseId, documentsAwaitCurator }: Readonly<{ message: CaseChatMessage; caseId: string; documentsAwaitCurator: boolean }>) {
  if (!message.attachmentKind || !message.attachmentId) return null;
  if (message.attachmentKind === "document" && documentsAwaitCurator) {
    return (
      <div className={CASE_CHAT_ATTACHMENT_CARD} data-testid="case-chat-attachment-await">
        <Icon name="folder" size={16} className="shrink-0" />
        <span className="min-w-0">
          <span className="block truncate">{message.attachmentLabel ?? "Документ дела"}</span>
          <span className="block t-meta text-fg-3">Документы {caseDocumentsWords.awaitCurator}.</span>
        </span>
      </div>
    );
  }
  if (message.attachmentKind === "document") {
    return <CaseChatDocumentAttachment caseId={caseId} slotId={message.attachmentId} label={message.attachmentLabel ?? "Документ дела"} />;
  }
  return (
    <Link href={`/tasks?task=${message.attachmentId}&kind=case&case=${caseId}`} className={`${CASE_CHAT_ATTACHMENT_CARD} underline decoration-transparent hover:decoration-inherit`}>
      <Icon name="check-square" size={16} />
      <span className="truncate">{message.attachmentLabel ?? "Задача дела"}</span>
    </Link>
  );
}
