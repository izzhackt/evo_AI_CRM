import type { QuickReply } from "./quick-replies.ts";

/**
 * Список «/» в памяти вкладки, отдельно на каждый источник: «WhatsApp» и «Переписка» читают его с разными правами. У каждого в
 * продажах своя версия (миграция 498), поэтому список забывают при правке и при смене человека в той же вкладке.
 */
type Cached = Readonly<{ at: number; replies: readonly QuickReply[] }>;
type Loader = () => Promise<QuickReply[]>;
let bySource = new WeakMap<Loader, Cached>();

/** Список живёт в памяти вкладки минуту: правка папки видна без перезагрузки, а лишних чтений нет. */
export const QUICK_REPLIES_TTL_MS = 60_000;

export const cachedQuickReplies = (loader: Loader): Cached | undefined => bySource.get(loader);
export function rememberQuickReplies(loader: Loader, replies: readonly QuickReply[]): Cached {
  const cached = { at: Date.now(), replies };
  bySource.set(loader, cached);
  return cached;
}
/** Список не старше минуты, иначе читается заново. Не прочитался — пусто: устаревший не отдаётся. */
export async function readQuickReplies(loader: Loader): Promise<readonly QuickReply[]> {
  const cached = bySource.get(loader);
  if (cached && Date.now() - cached.at < QUICK_REPLIES_TTL_MS) return cached.replies;
  try {
    const replies = await loader();
    rememberQuickReplies(loader, replies);
    return replies;
  } catch {
    return [];
  }
}
export function forgetQuickReplies(): void {
  bySource = new WeakMap();
}
