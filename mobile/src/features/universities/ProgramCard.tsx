// Карточка программы в выдаче подбора (веб: ProgramCard.tsx, 10.11.2026): направление и уровень, название, длительность и месяцы
// набора, «Подробнее». Своих фото у программ в каталоге нет: знак направления в плитке. Вся карточка - одна кнопка, она открывает окно
// программы. Новый вид (30.11.2026): белая карточка `HubCard` и плитка значка на мягком красном вместо тёмной плашки с красными
// пятнами (украшение без смысла), «Подробнее» - пилюлей действия, как у тестов на «Учёбе».
import {
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  Clock3,
  Cog,
  ConciergeBell,
  FlaskConical,
  Globe,
  GraduationCap,
  Laptop,
  Palette,
  Scale,
  Stethoscope,
  type LucideIcon,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import type { ProgramField } from "@web/lib/portal/program-facets";
import { universityLevelKey } from "@web/lib/portal/universities";

import { Pill } from "@/features/hub/controls";
import { HubCard, IconTile, font } from "@/features/hub/parts";
import { useTheme } from "@/theme/ThemeProvider";
import { PressableScale } from "@/ui/motion";
import { Text } from "@/ui/Text";

import type { UniversityStrings } from "./model";
import { programStarts, type ProgramRow } from "./program-model";

/** Картинка карточки - знак направления: своих фото у программ нет, а фото кампуса одинаково у всех карточек (веб: `FIELD_ICONS`). */
const FIELD_ICONS: Readonly<Record<ProgramField, LucideIcon>> = {
  it: Laptop,
  business: BriefcaseBusiness,
  engineering: Cog,
  medicine: Stethoscope,
  law: Scale,
  design: Palette,
  education: GraduationCap,
  science: FlaskConical,
  social: Globe,
  hospitality: ConciergeBell,
  other: BookOpen,
};

/** Строка факта: значок и серый текст; текст переносится, а не сжимается в столбик (`flexShrink`, не `flex: 1`). */
function Fact({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  const { tokens } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <View style={{ marginTop: 1 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon size={16} strokeWidth={1.6} color={tokens.text2} />
      </View>
      <Text variant="secondary" tone="text2" style={[font.sub, { flexShrink: 1 }]}>
        {children}
      </Text>
    </View>
  );
}

export function ProgramCard({ row, strings, onOpen, testID }: { row: ProgramRow; strings: UniversityStrings; onOpen: () => void; testID?: string }) {
  const { program, facets } = row;
  const Icon = FIELD_ICONS[facets.field];
  const level = strings[universityLevelKey(program.level)];
  const fieldLabel = strings[`programField.${facets.field}`];
  const starts = programStarts(program);
  const label = [program.title, level, fieldLabel, program.duration, starts].filter((part): part is string => typeof part === "string" && part !== "").join(". ");
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityHint={strings.programMore} onPress={onOpen} testID={testID}>
      <HubCard style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <IconTile icon={Icon} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="caption" tone="text2" style={font.label}>
              {fieldLabel}
            </Text>
            <Text variant="caption" tone="text2">
              {level}
            </Text>
          </View>
        </View>
        <Text variant="body" numberOfLines={3} style={font.rowTitle}>
          {program.title}
        </Text>
        {/* Факты слева, пилюля справа; когда рядом не помещается (экран 320 pt, крупный шрифт), пилюля уходит строкой ниже. */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", columnGap: 12, rowGap: 10 }}>
          {program.duration || starts ? (
            <View style={{ flexShrink: 1, gap: 6 }}>
              {program.duration ? <Fact icon={Clock3}>{program.duration}</Fact> : null}
              {starts ? <Fact icon={CalendarDays}>{starts}</Fact> : null}
            </View>
          ) : null}
          <View style={{ marginLeft: "auto" }}>
            <Pill label={strings.programMore} />
          </View>
        </View>
      </HubCard>
    </PressableScale>
  );
}
