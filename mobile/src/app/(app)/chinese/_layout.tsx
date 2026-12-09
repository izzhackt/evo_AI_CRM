import { Redirect, Stack } from "expo-router";

import { useChineseAccess } from "@/features/chinese/queries";
import { useStatusBarStyle } from "@/theme/useStatusBarStyle";

export const unstable_settings = { anchor: "index" };

// Решение владельца 09.12.2026: «Китайский» виден не клиенту всегда, клиенту только с выбором «Китай» (то же правило, что у пункта
// меню веба). Страж стоит в самом разделе: ссылка на него у остальных ведёт на «Главную».
export default function SectionLayout() {
  const statusBarStyle = useStatusBarStyle();
  const { pending, available } = useChineseAccess();
  if (pending) return null;
  if (!available) return <Redirect href="/home" />;
  return <Stack screenOptions={{ statusBarStyle, headerShown: false, animation: "slide_from_right" }} />;
}
