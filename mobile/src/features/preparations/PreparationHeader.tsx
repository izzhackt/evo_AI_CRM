// Шапка программы: вуз и название программы (набора каталога у выбора нет, решение владельца 04.12.2026); «Набор» и срок
// подачи заявки — только для чтения, их заполняет куратор; пустое не рисуется.
// Веб: `<header className="pt-page-header">` в `portal/preparations/[applicationId]/page.tsx`.
import { View } from "react-native";

import { catalogPreparationProgram, type CatalogPreparation } from "@web/lib/portal/catalog-preparations";
import type { PortalStrings } from "@web/lib/portal/i18n";
import { universityDateLabel } from "@web/lib/portal/universities";

import { useLang } from "@/i18n/LangProvider";

import { Text } from "@/ui/Text";

export function PreparationHeader({ saved, strings }: {
  saved: CatalogPreparation;
  strings: PortalStrings<"preparations">;
}) {
  const { lang } = useLang();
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
      {saved.intakeLabel ? (
        <Text variant="secondary" testID="prep-intake">
          {`${strings.applicationIntake}: ${saved.intakeLabel}`}
        </Text>
      ) : null}
      {saved.universityDeadlineOn ? (
        <Text variant="secondary" testID="prep-deadline">
          {`${strings.applicationDeadline}: ${universityDateLabel(saved.universityDeadlineOn, lang)}`}
        </Text>
      ) : null}
      <Text variant="secondary" tone="text2">
        {strings.saved}
      </Text>
      <Text variant="secondary" tone="text2">
        {strings.savedFacts}
      </Text>
    </View>
  );
}
