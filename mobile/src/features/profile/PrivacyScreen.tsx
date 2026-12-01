// «Конфиденциальность» - отдельный экран из «Настроек» «Профиля» (замечание владельца 01.12.2026: удаление аккаунта не на основной
// странице, а внутри настроек, как на обычных платформах). Внутри ссылка на политику, «Отозвать согласие на ИИ» и «Удалить аккаунт»,
// без поясняющих абзацев. Блок согласия остаётся здесь: политика на сайте и описание в магазине обещают отзыв согласия в самом
// приложении, а убрать его можно только вместе с правкой политики и текстов магазина и только по слову владельца.
import { ShieldCheck, X } from "lucide-react-native";
import { useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { HubCard, ListRow } from "@/features/hub/parts";
import { AiConsentRow } from "@/features/profile/AiConsent";
import { DeletionPanel } from "@/features/profile/DeletionPanel";
import { openExternal, PRIVACY_URL } from "@/features/profile/external";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { InlineAlert, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function PrivacyScreen({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { profile: web, m } = useLang();
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const [linkFailed, setLinkFailed] = useState(false);
  const open = async () => {
    setLinkFailed(false);
    if (!(await openExternal(PRIVACY_URL))) setLinkFailed(true);
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose} testID="privacy-modal">
      <View style={{ flex: 1, backgroundColor: tokens.bg }} testID="privacy-screen">
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>
          <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
            {web.privacyHeading}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={m("licenses.close")}
            onPress={onClose}
            hitSlop={8}
            testID="privacy-close"
            style={{ width: MIN_TARGET, height: MIN_TARGET, borderRadius: MIN_TARGET / 2, alignItems: "center", justifyContent: "center", backgroundColor: tokens.surface }}
          >
            <X size={20} strokeWidth={2} color={tokens.text} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: Math.max(insets.bottom, 16) + 24 }}>
          <HubCard style={{ overflow: "hidden" }}>
            <ListRow icon={ShieldCheck} title={web.privacyPolicy} onPress={() => void open()} testID="profile-privacy" />
          </HubCard>
          {linkFailed ? <InlineAlert message={m("profile.openFailed")} /> : null}
          {/* Согласие на ИИ: подпись, слово состояния и одна кнопка; чтение, сбой и повтор ведёт сама строка. */}
          <HubCard style={{ padding: 16 }}>
            <AiConsentRow />
          </HubCard>
          {/* Удаление - последним и отдельно, как в настройках обычных приложений. */}
          <HubCard style={{ padding: 16 }}>
            <DeletionPanel />
          </HubCard>
        </ScrollView>
      </View>
    </Modal>
  );
}
