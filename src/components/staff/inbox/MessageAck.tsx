import { CheckCheckIcon, CheckIcon, CircleAlertIcon, ClockIcon } from "lucide-react";

import { ackMark, ackWord } from "@/lib/v3/whatsapp-chat";
import type { WhatsAppAckName } from "@/lib/v3/whatsapp-chat";

/**
 * Отметка доставки у нашего сообщения, как в WhatsApp: часы, одна серая галочка, две серые, две синие (прочитано), «!» красным
 * (не доставлено). Видна значком; слово («доставлено») — для читалки и в подсказке: цвет один не говорит.
 */
export function MessageAck({ ack }: Readonly<{ ack: WhatsAppAckName | null }>) {
  const mark = ackMark(ack);
  const word = ackWord(ack);
  if (!mark || !word) return null;
  const Icon = mark === "pending" ? ClockIcon : mark === "sent" ? CheckIcon : mark === "error" ? CircleAlertIcon : CheckCheckIcon;
  const tone = mark === "read" ? "text-ack-read" : mark === "error" ? "text-danger" : "text-fg-3";
  return (
    <span className="inline-flex items-center" data-ack={ack ?? undefined} data-ack-mark={mark} title={word}>
      <Icon aria-hidden="true" className={`size-4 shrink-0 ${tone}`} />
      <span className="sr-only">{word}</span>
    </span>
  );
}
