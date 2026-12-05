/**
 * Запрос поиска в адресе страницы без перехода (`?q=`): ссылкой можно поделиться, обновление и «Назад» из дела возвращают
 * ту же выдачу, а страница читает запрос через `useSearchParams` и отбирает записи на месте.
 *
 * Состояние истории — `null`, а не `window.history.state`. Next.js связывает `history.replaceState` с `useSearchParams`,
 * только когда вызов не его собственный: состояние с его меткой `__NA` (а она есть в `window.history.state` каждой
 * страницы App Router) он принимает за свой вызов и адрес в маршрутизатор не передаёт. С `null` Next сам переносит свои
 * поля в новое состояние и обновляет `useSearchParams`. 05.12.2026 так и было: адрес менялся, а доска не отбиралась до
 * обновления страницы.
 */
export function replaceSearchParam(
  name: string,
  value: string,
  location: Pick<Location, "href" | "pathname" | "search" | "hash"> = window.location,
  history: Pick<History, "replaceState"> = window.history,
): void {
  const url = new URL(location.href);
  const trimmed = value.trim();
  if (trimmed) url.searchParams.set(name, trimmed); else url.searchParams.delete(name);
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(null, "", next);
}
