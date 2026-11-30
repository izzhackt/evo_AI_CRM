// Рамка экранов решения в «Чатах» (ответ куратора, решение по документу, решение по комплекту): стрелка назад, заголовок
// и прокрутка. Экраны лежат в стеке вкладки «Чаты» (`app/(app)/messages/...`), поэтому «назад» возвращает в ленту «Что нового», а
// не на другую вкладку. Нижний запас - под панель вкладок.
// В конце экрана - «Написать EVO» в беседу с командой (QA 30.11, C2): прежде это была плавающая кнопка, и с решения студент писал
// команде оттуда (в вебе она на этих экранах есть). Беседа есть только у клиента с сопровождением, как и у прежней кнопки.
import { useRouter } from "expo-router";
import { ArrowLeft, MessageCircle } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePortalApi } from "@/api/PortalApi";
import { go, WRITE_EVO_ROUTE } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { useTabBarClearance } from "@/shell/useTabBarClearance";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function DetailFrame({ title, backLabel, children, testID }: { title: string; backLabel: string; children: ReactNode; testID: string }) {
  const { tokens } = useTheme();
  const { t } = useLang();
  const { tier } = usePortalApi();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const back = () => (router.canGoBack() ? router.back() : router.navigate("/messages/updates"));
  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }} testID={testID}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: tokens.line }}>
        <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={back} testID="detail-back" hitSlop={4} style={{ width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" }}>
          <ArrowLeft size={22} strokeWidth={1.75} color={tokens.text} />
        </Pressable>
        <Text variant="body" bold accessibilityRole="header" style={{ flex: 1 }} testID="detail-title">
          {title}
        </Text>
      </View>
      <ScrollView testID="detail-scroll" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: Math.max(insets.bottom, 16) + clearance }}>
        {children}
        {tier === "assisted" ? <Button variant="ghost" icon={MessageCircle} label={t("home").writeAction} onPress={() => go(WRITE_EVO_ROUTE)} testID="detail-write-evo" /> : null}
      </ScrollView>
    </View>
  );
}
