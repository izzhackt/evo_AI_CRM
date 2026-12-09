import { createLucideIcon, type IconNode } from "lucide-react";
import { CHINESE_ICON_NAME, CHINESE_ICON_NODE } from "@/lib/portal/language-icons";

/** Значок «Китайского» — «中» (рисунок в `src/lib/portal/language-icons.ts`, общий с приложением). */
export const ChineseIcon = createLucideIcon(CHINESE_ICON_NAME, CHINESE_ICON_NODE as unknown as IconNode);
