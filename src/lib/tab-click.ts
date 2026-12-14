/**
 * Повторное нажатие на вкладку-ссылку (14.12.2026): пока вкладка открывается или если она ведёт ровно на текущий адрес,
 * нажатие не отправляет новый запрос странице. Иначе нетерпеливые нажатия встают в очередь на сервере и каждое следующее
 * отвечает дольше (на «Воронке поступления» — до 8 секунд).
 */
export function isRepeatTabClick(input: Readonly<{
  /** Вкладка уже открывается (`useLinkStatus`). */
  pending: boolean;
  href: string;
  here: Readonly<Pick<Location, "origin" | "pathname" | "search">>;
}>): boolean {
  if (input.pending) return true;
  const target = new URL(input.href, input.here.origin);
  return target.origin === input.here.origin && target.pathname === input.here.pathname && target.search === input.here.search;
}
