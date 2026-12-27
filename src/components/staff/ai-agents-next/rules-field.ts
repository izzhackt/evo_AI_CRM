/*
 * Поле «Правил агента» растёт по тексту и листается вместе со страницей, поэтому переход к разделу — это прокрутка
 * страницы к нужной строке поля. Где эта строка, видно только в копии поля с теми же переносами.
 */

/** Сколько знаков текста стоит перед строкой `line` (с нуля). */
export function lineOffset(text: string, line: number): number {
  return line > 0 ? text.split("\n").slice(0, line).join("\n").length + 1 : 0;
}

const COPIED = ["boxSizing", "borderStyle", "borderWidth", "paddingTop", "paddingLeft", "paddingRight", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "tabSize"] as const;

/** Ставит курсор в конец строки `line` (набранное не встаёт перед `##`) и подводит эту строку к верху окна. */
export function scrollFieldToLine(field: HTMLTextAreaElement | null, line: number): void {
  if (!field) return;
  const offset = lineOffset(field.value, line);
  const style = getComputedStyle(field);
  const copy = document.createElement("div");
  for (const name of COPIED) copy.style[name] = style[name];
  Object.assign(copy.style, { position: "absolute", visibility: "hidden", top: "0", left: "0", width: `${field.offsetWidth}px`, whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  const mark = document.createElement("span");
  mark.textContent = "\u200b";
  copy.append(field.value.slice(0, offset), mark);
  document.body.append(copy);
  const top = mark.offsetTop;
  copy.remove();
  const end = field.value.indexOf("\n", offset);
  const caret = end === -1 ? field.value.length : end;
  field.focus({ preventScroll: true });
  field.setSelectionRange(caret, caret);
  // Браузер без `field-sizing` оставляет поле со своей прокруткой — тогда листается и оно.
  field.scrollTop = top;
  window.scrollTo({ top: window.scrollY + field.getBoundingClientRect().top + top - field.scrollTop - 72 });
}

/** Строка заголовка, на котором сейчас читают (последнего выше верхней кромки окна); вверху текста — `null`. */
export function headingInView(idPrefix: string): number | null {
  let line: number | null = null;
  for (const node of document.querySelectorAll<HTMLElement>(`[id^="${idPrefix}-"]`)) {
    if (node.getBoundingClientRect().top > 96) break;
    line = Number(node.id.slice(idPrefix.length + 1));
  }
  return line;
}
