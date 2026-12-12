/**
 * Связь поля ответа с присутствием в диалоге: поле говорит «в нём есть текст» браузерным событием, не передавая сам текст.
 * Слушает `useConversationPresence`; без слушателя событие ничего не делает.
 */
export const INBOX_TYPING_EVENT = "evo:inbox-composer-input";

export function signalComposerInput(conversationId: string, hasText: boolean): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(INBOX_TYPING_EVENT, { detail: { conversationId, hasText } }));
}
