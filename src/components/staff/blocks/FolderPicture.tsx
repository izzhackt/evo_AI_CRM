import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/** Тон папки (`--folder-*`, staff.css): что он значит, решает экран. `grey` — закрытая, архив, служебная. */
export type FolderTone = "blue" | "green" | "orange" | "violet" | "teal" | "pink" | "brick" | "grey";
const SIZE = { lg: "h-[61px] w-[76px]", md: "h-[51px] w-16", sm: "h-6 w-[30px]" } as const;

const BACK = "M4 9a5 5 0 0 1 5-5h12.2a5 5 0 0 1 3.6 1.5l3 3a5 5 0 0 0 3.6 1.5H51a5 5 0 0 1 5 5v24a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z";
const FRONT = "M4 25a4 4 0 0 1 4-4h44a4 4 0 0 1 4 4v14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z";
const FRONT_OPEN = "M8.6 25.1a4 4 0 0 1 3.9-3.1h42a4 4 0 0 1 3.9 4.9L55 40.9a4 4 0 0 1-3.9 3.1H8.5a4.5 4.5 0 0 1-4.4-5.5Z";

/**
 * Папка с бумагами: стенки, листы и знак на передней стенке. У открытой папки стенка откинута и листы видны выше. Рисунок — украшение:
 * имя папки и её состояние всегда стоят рядом словами. Большая (`lg`) — плитка «Базы знаний», маленькая (`sm`) — у строки списка, без знака.
 */
export function FolderPicture({ tone, sign: Sign, open = false, size = "md" }: Readonly<{
  tone: FolderTone;
  sign?: LucideIcon;
  open?: boolean;
  size?: "lg" | "md" | "sm";
}>) {
  const small = size === "sm";
  return (
    <svg viewBox="0 0 60 48" data-tone={tone} className={cn("v3-folder shrink-0", SIZE[size])} aria-hidden="true">
      <path className="v3-folder-back" d={BACK} />
      <g className="v3-folder-papers">
        <rect className="v3-folder-sheet" x={13} y={open ? 3 : 11} width={36} height={26} rx={2.5} />
        <rect className="v3-folder-page" x={9} y={open ? 7 : 14} width={36} height={26} rx={2.5} />
        {small ? null : <path className="v3-folder-line" d={open ? "M15 13h20M15 17.5h13" : "M15 18h18"} />}
      </g>
      <path className="v3-folder-front" d={open ? FRONT_OPEN : FRONT} />
      {Sign && !small ? <Sign className="v3-folder-sign" x={open ? 24.5 : 23} y={open ? 26 : 25.5} width={14} height={14} strokeWidth={2.25} /> : null}
    </svg>
  );
}
