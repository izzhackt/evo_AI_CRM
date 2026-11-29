/**
 * Курсор мыши или тачпада есть (`pointer: fine`): поле можно сразу брать в фокус, как у ChatGPT. На телефоне и планшете
 * фокус в поле сам открывает клавиатуру и закрывает пол-экрана, поэтому поле там берут в фокус только по нажатию. Серверной
 * разметке и браузеру без `matchMedia` — «нет».
 */
export function hasFinePointer(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
}
