// Вкладка «Учёба» (новый вид приложения, 30.11.2026): оглавление разделов, что были в меню ☰ под «Учёба» - CSCA (только у
// студента с выбором «Китай»), «Английский», «Тесты». Экран собирает срез «Учёба/Ещё».
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";
import { useLang } from "@/i18n/LangProvider";

export function StudyScreen() {
  const { m } = useLang();
  return (
    <Screen topInset={false} tabBar>
      <Text variant="display" accessibilityRole="header" testID="study-screen">
        {m("shell.tabStudy")}
      </Text>
    </Screen>
  );
}
