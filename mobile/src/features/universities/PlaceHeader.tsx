// Шапка страницы страны и города в новом виде (30.11.2026): фото со скруглением карточки, крупное название (30, как `HubTitle`),
// справа от него действие («Все страны»), а когда рядом не помещается (экран 320 pt, крупный шрифт) - строкой ниже; под
// названием число вузов и городов. Без абзацев-описаний (замечание владельца 01.12.2026).
import type { ReactNode } from "react";
import { View } from "react-native";

import { HubTitle } from "@/features/hub/parts";
import { Text } from "@/ui/Text";

export function PlaceHeader({ photo, title, counts, action = null }: { photo: ReactNode; title: string; counts: string; action?: ReactNode }) {
  return (
    <View style={{ gap: 12 }}>
      {photo}
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12 }}>
          <HubTitle>{title}</HubTitle>
          {action}
        </View>
        <Text variant="secondary" tone="text2" testID="place-counts">
          {counts}
        </Text>
      </View>
    </View>
  );
}
