"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

/**
 * Лист на экране по ширине рамки и A4 при печати. Левое поле не убирать: номера и значки пунктов Word ставит
 * в поле слева от текста (до 0,5 дюйма), без поля они обрезаются вместе с первыми буквами.
 */
const PAGE_STYLE = `
  @page { size: A4; margin: 18mm 0; }
  body { margin: 0; background: #fff; }
  .docx-wrapper { background: #fff !important; padding: 0 !important; display: block !important; }
  .docx-wrapper > section.docx {
    box-sizing: border-box; box-shadow: none !important; width: 100% !important; max-width: 816px; min-height: 0 !important;
    margin: 0 auto !important; padding: 24px 5% 24px max(56px, 9%) !important;
  }
  @media print {
    .docx-wrapper > section.docx { max-width: none; padding: 0 20mm 0 24mm !important; }
    .docx-wrapper > section.docx + section.docx { break-before: page; }
  }
`;

/**
 * Договор в отдельной рамке: docx-preview рисует Word-файл, текст можно править, «Скачать PDF» — печать только этой
 * рамки («Сохранить как PDF»). Рамка без скриптов; печать разрешена.
 */
export function ContractPreview({ docx, name, onBack }: Readonly<{ docx: Blob; name: string; onBack(): void }>) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let active = true;
    const page = frame.current?.contentDocument;
    if (!page) return;
    void import("docx-preview")
      // Шрифты и картинки из файла — data:-ссылками: blob:-ссылки библиотека не отзывает, они копились бы.
      .then(({ renderAsync }) => renderAsync(docx, page.body, page.head, { useBase64URL: true }))
      .then(() => {
        const style = page.createElement("style");
        style.textContent = PAGE_STYLE;
        page.head.appendChild(style);
        page.title = name;
        page.body.contentEditable = "true";
        page.body.spellcheck = false;
        if (active) setState("ready");
      })
      .catch(() => { if (active) setState("failed"); });
    return () => { active = false; };
  }, [docx, name]);

  /** Имя файла PDF берётся из заголовка: на время печати ставим название договора и на странице. */
  function print() {
    const view = frame.current?.contentWindow;
    if (!view) return;
    const title = document.title;
    document.title = name;
    view.focus();
    view.print();
    document.title = title;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={state !== "ready"} onClick={print}>Скачать PDF</Button>
        <Button type="button" variant="outline" onClick={onBack}>Изменить данные</Button>
        <p role="status" className="t-meta text-fg-3">
          {state === "loading" ? "Открываем договор…" : state === "failed" ? "Не получилось показать договор."
            : "Текст можно править. В окне печати — «Сохранить как PDF»."}
        </p>
      </div>
      <iframe ref={frame} title="Договор" sandbox="allow-same-origin allow-modals" className="h-[75vh] w-full rounded-ctl border border-border bg-white" />
    </div>
  );
}
