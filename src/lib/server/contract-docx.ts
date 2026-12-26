/**
 * Подстановка меток `{client_name}` в DOCX-шаблон договора. Метка может быть разрезана Word на несколько кусков текста,
 * поэтому ищем её в склеенном тексте абзаца. Неизвестные метки остаются на месте — их видно в предпросмотре.
 */
import "server-only";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import PizZip from "pizzip";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const TEXT_PARTS = /^word\/(?:document|header\d*|footer\d*)\.xml$/;
const PLACEHOLDER = /\{([a-z0-9_]+)\}/g;

export function fillContractTemplate(template: Uint8Array, values: Readonly<Record<string, string>>): Buffer {
  const zip = new PizZip(template);
  const parts = Object.keys(zip.files).filter((name) => TEXT_PARTS.test(name));
  if (!parts.includes("word/document.xml")) throw new Error("contract_template_invalid");
  for (const name of parts) {
    const document = new DOMParser().parseFromString(zip.file(name)!.asText(), "application/xml");
    for (const paragraph of Array.from(document.getElementsByTagNameNS(W, "p"))) fillParagraph(paragraph, values);
    zip.file(name, new XMLSerializer().serializeToString(document));
  }
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
}

function fillParagraph(paragraph: Element, values: Readonly<Record<string, string>>): void {
  const texts = Array.from(paragraph.getElementsByTagNameNS(W, "t"));
  const full = texts.map((node) => node.textContent ?? "").join("");
  if (!full.includes("{")) return;
  // С конца, чтобы позиции ранних меток не сдвигались.
  for (const match of [...full.matchAll(PLACEHOLDER)].reverse()) {
    if (Object.hasOwn(values, match[1])) replaceRange(texts, match.index, match.index + match[0].length, values[match[1]]);
  }
}

function replaceRange(texts: readonly Element[], start: number, end: number, value: string): void {
  let offset = 0;
  let written = false;
  for (const node of texts) {
    const text = node.textContent ?? "";
    const from = offset;
    offset += text.length;
    if (offset <= start || from >= end) continue;
    const head = text.slice(0, Math.max(0, start - from));
    const tail = text.slice(Math.min(text.length, end - from));
    node.textContent = written ? head + tail : head + value + tail;
    node.setAttribute("xml:space", "preserve");
    written = true;
  }
}
