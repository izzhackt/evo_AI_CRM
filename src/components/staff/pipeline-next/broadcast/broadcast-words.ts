import type { StatusChipTone } from "@/components/staff/blocks/StatusChip";
import { plural } from "@/components/staff/marketing-next/marketing-next-format";
import {
  FUNNEL_BROADCAST_TEXT_LIMIT,
  type FunnelBroadcast,
  type FunnelBroadcastErrorCode,
  type FunnelBroadcastHoldReason,
  type FunnelBroadcastRecipient,
  type FunnelBroadcastState,
} from "@/lib/v3/funnel-broadcast-contract";
import { QUICK_REPLY_FILE_PREFIX } from "@/lib/v3/quick-replies";

import { sendingDays } from "./broadcast-model";

/** Слова рассылки. Коды из базы на экран не попадают: здесь у каждого свои слова. */

/** Кому из отмеченных колонок не уйдёт и почему; `null` — всем уйдёт. */
export function notSentWords({ waiting, silent }: Readonly<{ waiting: number; silent: number }>): string | null {
  const parts = [waiting ? `ждут ответа ${waiting}` : "", silent ? `не писали ${silent}` : ""].filter(Boolean);
  return parts.length ? `Не уйдёт: ${parts.join(", ")}` : null;
}

export const peopleCount = (count: number): string => plural(count, "человек", "человека", "человек");
export const toPeople = (count: number): string => plural(count, "человеку", "людям", "людям");

const CHIPS: Readonly<Record<FunnelBroadcastRecipient["status"], Readonly<{ label: string; tone: StatusChipTone }>>> = {
  queued: { label: "в очереди", tone: "neutral" },
  sending: { label: "отправляется", tone: "neutral" },
  sent: { label: "отправлено", tone: "ok" },
  failed: { label: "не отправлено", tone: "danger" },
  unknown: { label: "без подтверждения", tone: "warn" },
  skipped: { label: "пропущено", tone: "neutral" },
};

/** Ответ клиента важнее того, что мы ему отправили. */
export function recipientChip({ status, replied }: Pick<FunnelBroadcastRecipient, "status" | "replied">) {
  return replied ? { label: "есть ответ", tone: "info" as const } : CHIPS[status];
}

export const ERROR_WORDS: Readonly<Record<FunnelBroadcastErrorCode, string>> = {
  forbidden: "Рассылать может только администратор.",
  disabled: "Рассылки выключены.",
  sender_offline: "Отправщик на сервере не запущен.",
  busy: "Уже идёт другая рассылка.",
  no_recipients: "Никому из выбранных отправить нельзя.",
  invalid: "Проверьте текст и список получателей.",
  unavailable: "Не получилось. Повторите.",
};

type Hours = Pick<FunnelBroadcastState, "windowStartHour" | "windowEndHour">;
const hoursWords = ({ windowStartHour, windowEndHour }: Hours) => `с ${windowStartHour || 9}:00 до ${windowEndHour || 20}:00`;

/**
 * Почему сейчас никому не уходит; пауза и стоп самого администратора видны из названия — `null`. «switch_off» у паузы хранится и после
 * того, как рассылки снова включили, поэтому говорим о нём, только пока они выключены.
 */
export function holdWords(reason: FunnelBroadcastHoldReason | null, state: Hours & Pick<FunnelBroadcastState, "enabled">): Readonly<{ text: string; problem: boolean }> | null {
  switch (reason) {
    case "switch_off": return state.enabled ? null : { text: "Рассылки выключены.", problem: false };
    case "failures": return { text: "Несколько сообщений подряд не ушли.", problem: true };
    case "creator_not_admin": return { text: "Запустивший рассылку больше не администратор.", problem: true };
    case "outside_hours": return { text: `Отправляем ${hoursWords(state)}.`, problem: false };
    case "daily_limit": return { text: "Лимит на сегодня исчерпан, продолжим завтра.", problem: false };
    case "channel_not_ready": return { text: "Номер WhatsApp сейчас не готов.", problem: true };
    case "sender_offline": return { text: "Отправщик на сервере не отвечает.", problem: true };
    default: return null;
  }
}

/** Начало текста одной строкой — так рассылки узнают в полосе хода. */
export function excerpt(text: string, limit = 40): string {
  const characters = Array.from(text.replace(/\s+/gu, " ").trim());
  return characters.length <= limit ? characters.join("") : `${characters.slice(0, limit - 1).join("").trimEnd()}…`;
}

export function stripTitle({ status, text }: Pick<FunnelBroadcast, "status" | "text">): string {
  if (status === "running") return `Идёт рассылка «${excerpt(text)}»`;
  return status === "paused" ? "Рассылка на паузе" : status === "stopped" ? "Рассылка остановлена" : "Рассылка закончена";
}

/** Темп и срок отправки. Пока состояние не прочитано, числа — из правил рассылки (50 в день, 9–20). */
export function paceLine(state: FunnelBroadcastState | null, count: number): string {
  const limit = state?.dailyLimit || 50;
  const hours = hoursWords(state ?? { windowStartHour: 9, windowEndHour: 20 });
  const base = `По одному, с паузой 1–2 минуты, не больше ${limit} в день, ${hours}.`;
  return count > 0 ? `${base} Уйдёт за ${sendingDays(count, limit, state?.sentToday ?? 0)} дн.` : base;
}

/** Что сказать, когда путь отправки текст не принял (`normalizeFunnelBroadcastText` вернул `null`). */
export function textRefusal(raw: string): string {
  const text = raw.trim();
  if (text.length > FUNNEL_BROADCAST_TEXT_LIMIT) return `Сообщение длиннее ${FUNNEL_BROADCAST_TEXT_LIMIT} знаков.`;
  if (text.startsWith(QUICK_REPLY_FILE_PREFIX)) return "Уберите «📎» в начале: рассылка отправляет только текст.";
  return "Выберите быстрый ответ или напишите текст.";
}
