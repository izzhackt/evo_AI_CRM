import type { QuickReply } from "./quick-replies.ts";

/**
 * Список «/» в памяти вкладки, отдельно на каждый источник: «WhatsApp» и «Переписка» читают его с разными правами. У каждого в
 * продажах своя версия (миграция 498), поэтому список забывают при правке и при смене человека в той же вкладке.
 */
type Cached = Readonly<{ at: number; replies: readonly QuickReply[] }>;
type Loader = () => Promise<QuickReply[]>;
let bySource = new WeakMap<Loader, Cached>();

export const cachedQuickReplies = (loader: Loader): Cached | undefined => bySource.get(loader);
export function rememberQuickReplies(loader: Loader, replies: readonly QuickReply[]): void {
  bySource.set(loader, { at: Date.now(), replies });
}
export function forgetQuickReplies(): void {
  bySource = new WeakMap();
}
