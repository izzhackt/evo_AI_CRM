// Раскрывающаяся строка результата теста: `<details>` сайта (`.pt-res-details`, `.pt-res-more`). Заголовок со стрелкой и целью
// нажатия не меньше 44 pt, под ним содержимое; читалка слышит «развёрнуто/свёрнуто» (`expanded`). Новый вид (30.11.2026): `row` -
// строка в карточке-группе (`RowGroup`: разбор задания, профессия), `card` - отдельная карточка без рамки («Как читать результат…»),
// `link` - переключатель-ссылка под группой («Посмотреть остальные направления»).
import { ChevronDown, ChevronUp } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { HubCard, font } from "@/features/hub/parts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function Disclosure({ title, children, variant = "card", testID }: { title: string; children: ReactNode; variant?: "card" | "row" | "link"; testID?: string }) {
  const { tokens } = useTheme();
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronUp : ChevronDown;
  const link = variant === "link";
  const toggle = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen((value) => !value)}
      testID={testID ? `${testID}-toggle` : undefined}
      style={({ pressed }) => ({
        minHeight: link ? MIN_TARGET : 56,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: link ? "flex-start" : "space-between",
        gap: link ? 4 : 12,
        paddingVertical: link ? 0 : 10,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {/* Название строки не обрезается: длинная подпись навыка или профессии переносится, стрелка остаётся справа. */}
      <Text variant={link ? "secondary" : "body"} bold={link} tone={link ? "accent" : "text"} style={link ? { flexShrink: 1 } : [font.rowTitle, { flex: 1 }]}>
        {title}
      </Text>
      <Icon size={18} strokeWidth={2} color={link ? tokens.accent : tokens.text2} />
    </Pressable>
  );
  const body = open ? <View style={{ gap: 12, paddingBottom: link ? 0 : 16 }}>{children}</View> : null;
  if (variant === "card") {
    return (
      <HubCard testID={testID} style={{ paddingHorizontal: 16 }}>
        {toggle}
        {body}
      </HubCard>
    );
  }
  return (
    <View testID={testID} style={link ? { gap: 10 } : { paddingHorizontal: 16 }}>
      {toggle}
      {body}
    </View>
  );
}
