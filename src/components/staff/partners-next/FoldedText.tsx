"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Длиннее этого текст открывается свёрнутым: иначе одно письмо занимает весь экран. */
const LONG_CHARS = 900;
const LONG_LINES = 14;

/** Письмо или сводка: начало и «Показать полностью». Свёрнутый текст остаётся на странице и читается поиском. */
export function FoldedText({ text, className }: Readonly<{ text: string; className?: string }>) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG_CHARS || text.split("\n").length > LONG_LINES;
  return (
    <div className={cn("min-w-0", className)}>
      <p className={cn("t-body-compact whitespace-pre-wrap break-words text-fg", long && !open && "line-clamp-[10]")}>{text}</p>
      {long ? (
        <Button variant="link" aria-expanded={open} className="-ml-1" onClick={() => setOpen(!open)}>
          {open ? "Свернуть" : "Показать полностью"}
        </Button>
      ) : null}
    </div>
  );
}
