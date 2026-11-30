// Вкладка «Ещё» (новый вид приложения, 30.11.2026): профиль, оплата, университеты, профессии - разделы, что были в меню ☰.
// Экран собирает срез «Учёба/Ещё».
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";
import { useLang } from "@/i18n/LangProvider";

export function MoreScreen() {
  const { m } = useLang();
  return (
    <Screen topInset={false} tabBar>
      <Text variant="display" accessibilityRole="header" testID="more-screen">
        {m("shell.tabMore")}
      </Text>
    </Screen>
  );
}
