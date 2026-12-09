import { createLucideIcon, type IconNode } from "lucide-react-native";
import { CHINESE_ICON_NAME, CHINESE_ICON_NODE } from "@web/lib/portal/language-icons";

/** Значок «Китайского» — «中» (рисунок в `src/lib/portal/language-icons.ts`, общий с вебом). */
export const ChineseIcon = createLucideIcon(CHINESE_ICON_NAME, CHINESE_ICON_NODE as unknown as IconNode);
