import Link from "next/link";

import { Icon } from "@/components/icons";

/** Плитка вложения под текстом сообщения: одна на документ, задачу и состояние «ждёт куратора». */
export const CASE_CHAT_ATTACHMENT_CARD = "mt-1.5 flex min-h-11 items-center gap-2 rounded-ctl border border-border bg-surface px-3 py-2 t-body-compact text-fg";

/** Прежняя ссылка на вкладку «Документы» дела: остаётся, когда файл не открыть в окне (не PDF и не фото, нет права, сбой). */
export function CaseChatDocumentFallback({ caseId, label }: Readonly<{ caseId: string; label: string }>) {
  return (
    <Link href={`/profile?case=${caseId}&tab=documents`} className={`${CASE_CHAT_ATTACHMENT_CARD} underline decoration-transparent hover:decoration-inherit`}>
      <Icon name="folder" size={16} className="shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  );
}
