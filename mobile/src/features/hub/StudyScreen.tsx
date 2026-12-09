// Вкладка «Учёба» (новый вид приложения, 30.11.2026): оглавление разделов, что были в меню ☰ под «Учёба». Карточка CSCA (только
// у студента с выбором «Китай», `useCscaAccess`), строка «Уроки английского», строки тестов (без профориентации) и последней -
// «Университеты» (замечание шефа 02.12.2026: перенесены сюда из «Ещё»).
import { View } from "react-native";

import { useRefetchOnFocus } from "@/api/queries";
import { ChineseStudyRow } from "@/features/chinese/ChineseStudyRow";
import { useChineseAccess } from "@/features/chinese/queries";
import { CscaStudyCard } from "@/features/hub/CscaStudyCard";
import { HubTitle } from "@/features/hub/parts";
import { EnglishStudySection, TestsStudySection, UniversitiesStudySection } from "@/features/hub/StudySections";
import { usePortalRefresh } from "@/features/hub/use-portal-refresh";
import { useCscaAccess } from "@/features/learning/csca/useCscaAccess";
import { useLang } from "@/i18n/LangProvider";
import { EnterItem } from "@/ui/motion";
import { Screen } from "@/ui/Screen";

export function StudyScreen() {
  const { m } = useLang();
  useRefetchOnFocus();
  const csca = useCscaAccess();
  const chinese = useChineseAccess();
  const { refreshing, refresh } = usePortalRefresh();
  // Пока выбор страны читается, карточки CSCA нет (не мигает у остальных стран); секции ниже от неё не зависят.
  const offset = (csca.available ? 1 : 0) + (chinese.available ? 1 : 0);
  return (
    <Screen topInset={false} tabBar onRefresh={refresh} refreshing={refreshing}>
      <View style={{ gap: 16 }} testID="study-screen">
        <HubTitle testID="title-study">{m("shell.tabStudy")}</HubTitle>
        {csca.available ? (
          <EnterItem index={0}>
            <CscaStudyCard />
          </EnterItem>
        ) : null}
        {chinese.available ? <ChineseStudyRow index={csca.available ? 1 : 0} /> : null}
        <EnglishStudySection index={offset} />
        <TestsStudySection index={offset + 1} />
        <UniversitiesStudySection index={offset + 2} />
      </View>
    </Screen>
  );
}
