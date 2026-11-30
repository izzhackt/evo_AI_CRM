// Значки нижней панели (новый вид приложения, 30.11.2026): контур Lucide толщиной 2 у невыбранных вкладок, у выбранной -
// та же форма залитая, а внутренние детали (дверь, строки, корешок) вырезаны цветом плашки (`cut`). Формы - из Lucide, как на
// сайте, чтобы значки кабинета и приложения совпадали.
import { BookOpen, FileText, House, LayoutGrid, MessageCircle } from "lucide-react-native";
import Svg, { Path, Rect } from "react-native-svg";

import type { TabId } from "@/shell/sections";

const HOUSE = "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const DOC = "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z";
const BUBBLE = "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719";
const BOOK = "M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z";

const OUTLINE = { home: House, documents: FileText, messages: MessageCircle, study: BookOpen, more: LayoutGrid } as const;

/** Значок вкладки: контур (`filled` false) или залитая форма с вырезами цвета `cut`. */
export function TabIcon({ id, filled, color, cut, size = 24 }: { id: TabId; filled: boolean; color: string; cut: string; size?: number }) {
  if (!filled) {
    const Icon = OUTLINE[id];
    return <Icon size={size} strokeWidth={2} color={color} />;
  }
  const solid = { fill: color, stroke: color, strokeWidth: 2, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" testID={`tab-icon-${id}-filled`}>
      {id === "home" ? (
        <>
          <Path d={HOUSE} {...solid} />
          <Path d="M9.75 22.5V15a1 1 0 0 1 1-1h2.5a1 1 0 0 1 1 1v7.5z" fill={cut} />
        </>
      ) : null}
      {id === "documents" ? (
        <>
          <Path d={DOC} {...solid} />
          <Path d="M14 2.5v4.5a1 1 0 0 0 1 1h4.5" fill="none" stroke={cut} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M10 9H8M16 13H8M16 17H8" fill="none" stroke={cut} strokeWidth={2} strokeLinecap="round" />
        </>
      ) : null}
      {id === "messages" ? <Path d={BUBBLE} {...solid} /> : null}
      {id === "study" ? (
        <>
          <Path d={BOOK} {...solid} />
          <Path d="M12 6v12" fill="none" stroke={cut} strokeWidth={1.6} strokeLinecap="round" />
        </>
      ) : null}
      {id === "more" ? (
        <>
          <Rect x={3} y={3} width={7} height={7} rx={1.5} fill={color} stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
          <Rect x={14} y={3} width={7} height={7} rx={1.5} fill={color} stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
          <Rect x={14} y={14} width={7} height={7} rx={1.5} fill={color} stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
          <Rect x={3} y={14} width={7} height={7} rx={1.5} fill={color} stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
        </>
      ) : null}
    </Svg>
  );
}
