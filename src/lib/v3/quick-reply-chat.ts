import type { QuickReply } from "./quick-replies.ts";
import {
  QUICK_REPLY_ATTACH_MAX_BYTES, quickReplyFilesSummary, type QuickReplyMime, type QuickReplyPackage,
} from "./quick-reply-packages.ts";

/** Пакеты быстрых ответов в чате WhatsApp: что прикладывается файлом, что уходит ссылкой. Чистая логика, без Supabase. */
const LINK_LABELS: Readonly<Record<QuickReplyMime, string>> = { "image/jpeg": "Фото", "image/png": "Фото", "video/mp4": "Видео", "application/pdf": "Файл" };

/**
 * Пакеты для «/» в WhatsApp: файлы до 10 МБ прикладываются, большие уходят ссылками `<портал>/f/<код>` в тексте. Файл, который
 * отправить нельзя, не берётся; пакет, в котором отправить нечего, в список не попадает.
 */
export function chatQuickReplies(packages: readonly QuickReplyPackage[], portalOrigin: string): QuickReply[] {
  return packages.flatMap((pack): QuickReply[] => {
    const sendable = pack.files.filter((file) => file.sendable);
    const files = sendable.filter((file) => file.byteSize <= QUICK_REPLY_ATTACH_MAX_BYTES).map(({ id, name }) => ({ id, name }));
    const big = sendable.filter((file) => file.byteSize > QUICK_REPLY_ATTACH_MAX_BYTES && file.link !== null);
    const links = big.map((file, index) => {
      const label = LINK_LABELS[file.mime];
      const same = big.filter((other) => LINK_LABELS[other.mime] === label).length;
      const number = big.slice(0, index).filter((other) => LINK_LABELS[other.mime] === label).length + 1;
      return `${label}${same > 1 ? ` ${number}` : ""}: ${portalOrigin}/f/${file.link}`;
    });
    if (pack.body.trim() === "" && files.length === 0 && links.length === 0) return [];
    const summary = quickReplyFilesSummary(sendable);
    return [{
      id: pack.id, title: pack.title, body: pack.body,
      ...(files.length ? { files } : {}), ...(links.length ? { links } : {}), ...(summary ? { summary } : {}),
    }];
  });
}
