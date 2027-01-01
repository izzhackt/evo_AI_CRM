import { dateWarning, type DateWarningKind } from "@/lib/date-warnings";

/**
 * Предупреждение под полем даты — не запрет. В имя поля не входит (`aria-hidden` внутри `label`), читается его описанием:
 * поле ссылается на `id` через `aria-describedby`, поэтому строка есть всегда и прячется, пока предупреждать не о чем.
 */
export function DateWarning({ id, value, kind }: Readonly<{ id: string; value: string; kind: DateWarningKind }>) {
  const text = dateWarning(value, kind);
  return <span id={id} aria-hidden="true" className={text ? "mt-1 block t-meta text-warn" : "hidden"}>{text}</span>;
}
