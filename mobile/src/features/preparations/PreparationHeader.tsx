// Шапка программы: вуз и название программы (набора каталога у выбора нет, решение владельца 04.12.2026).
// Веб: `<header className="pt-page-header">` в `portal/preparations/[applicationId]/page.tsx`.
import { View } from "react-native";

import { catalogPreparationProgram, type CatalogPreparation } from "@web/lib/portal/catalog-preparations";
import type { PortalStrings } from "@web/lib/portal/i18n";

import { Text } from "@/ui/Text";

export function PreparationHeader({ saved, strings }: {
  saved: CatalogPreparation;
  strings: PortalStrings<"preparations">;
}) {
  return (
    <View style={{ gap: 6 }} testID="prep-header">
      <Text variant="caption" tone="text2" testID="prep-university">
        {saved.content.name}
      </Text>
      <Text variant="title" accessibilityRole="header" testID="prep-title">
        {catalogPreparationProgram(saved)?.title ?? saved.content.name}
      </Text>
      <Text variant="secondary" bold testID="prep-status">
        {strings[`status.${saved.applicationStatus}`]}
      </Text>
      <Text variant="secondary" tone="text2">
        {strings.saved}
      </Text>
      <Text variant="secondary" tone="text2">
        {strings.savedFacts}
      </Text>
    </View>
  );
}
