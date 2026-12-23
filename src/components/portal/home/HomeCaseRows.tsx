"use client";

import { useState, type ReactNode } from "react";

import { HomeIcon } from "./HomeParts";

/**
 * Следующие дела «Что сделать сейчас»: `first` видно сразу, `rest` раскрывает кнопка «Ещё N» прямо в карточке, та же
 * кнопка сворачивает их обратно (владелец, 23.12.2026). Строки рисует `HomeCase` на сервере.
 */
export function HomeCaseRows({ first, rest, more, less }: Readonly<{
  first: readonly ReactNode[];
  rest: readonly ReactNode[];
  more: string;
  less: string;
}>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ul className="pt-home-case-next">
        {first}
        {open ? rest : null}
      </ul>
      {rest.length > 0 ? (
        <button type="button" className="pt-link pt-home-case-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? less : more}
          <HomeIcon name="more" />
        </button>
      ) : null}
    </>
  );
}
