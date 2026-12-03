/**
 * Письмо-приглашение в кабинет живёт теперь только в карточке лида; из карточки дела его убрали (решение владельца
 * 03.12.2026: готовое сообщение для WhatsApp, письма и всё вокруг них не нужны). Эти два правила уйдут вместе с карточкой
 * лида в следующем PR ряда «Кабинет студента».
 */

/**
 * Адрес считается подтверждённым, только если сам студент указал его в одобренной анкете. Всё остальное
 * пришло из карточки клиента, которую набирает сотрудник: опечатка отдаст кабинет чужому человеку.
 */
export function inviteEmailConfirmed(
  email: string | null,
  application: Readonly<{ status: string; email: string }> | null | undefined,
): boolean {
  if (!email || application?.status !== "approved") return false;
  return application.email.trim().toLowerCase() === email.trim().toLowerCase();
}

/**
 * Показывать ли «Приглашение уйдёт на …» после ответа действия. Пока форма остаётся рабочей (в том числе
 * при `blocked`: «остановлено, письмо не отправлялось»), адрес виден. Приглашение уже выдано или ждёт
 * регистрации: оно живёт со своим адресом, и «уйдёт на» больше не про него.
 */
export function inviteAddressVisible(status: string | undefined): boolean {
  return status === undefined || ["invalid", "unavailable", "inviteFailed", "forbidden", "blocked"].includes(status);
}
