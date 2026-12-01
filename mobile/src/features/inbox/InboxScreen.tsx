// «Чаты» (новый вид 30.11.2026): список бесед, как в Telegram. «Команда EVO» - беседа с куратором, «Что нового» - лента новостей
// по делу (веб InboxList), «Эви» - ИИ-профориентатор: строка есть только там, где приложение и так пускает к Эви (согласие на
// ИИ-помощников не отозвано, ключ на сервере есть или не узнан: `useEviEntry`, то же решение, что у входа на «Профессиях»).
// Превью беседы - последнее сообщение (своё - с «Вы: »), у Эви - её роль («ИИ-профориентатор EVO»): переписки с ней здесь нет.
// Время беседы - время последнего сообщения за любой день (веб `chatTime`), у ленты - время последней новости. Число у ленты -
// непрочитанные уведомления. У беседы числа нет: сервер держит одно непрочитанное уведомление о сообщениях на дело (миграция
// 330), поэтому строка беседы показывает точку «есть новые», а не число, которое было бы выдумкой.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useChatLatest } from "@/api/inbox-queries";
import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey, useNotifications, useRefetchOnFocus } from "@/api/queries";
import { chatHasUnreadFromTeam, unreadNotifications } from "@/domain/inbox-model";
import { portalNotificationText } from "@/domain/presentation";
import { CaseHelpCard } from "@/features/inbox/CaseHelpCard";
import { ChatAvatar } from "@/features/inbox/ChatAvatar";
import { timeLabel } from "@/features/inbox/format";
import { useEviEntry } from "@/features/learning/evi/hooks";
import { go } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { BADGE_MAX_FONT_SCALE } from "@/shell/badge";
import { useOpenSection } from "@/shell/open-section";
import { EVI_ROUTE } from "@/shell/tab-bar-rules";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { InlineAlert } from "@/ui/CardParts";
import { EnterItem } from "@/ui/motion";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

const AVATAR = 54;
const TABULAR = { fontVariant: ["tabular-nums" as const] };

type RowProps = {
  avatar: ReactNode;
  title: string;
  /** Метка рядом с именем («ИИ» у Эви). */
  chip?: string | null;
  preview: string;
  time?: string | null;
  /** Число непрочитанного (кружок с числом). */
  badge?: number;
  /** «Есть новые» без числа (точка). */
  dot?: boolean;
  /** Разделитель под строкой: от начала текста, как в Telegram; у последней строки его нет. */
  divider: boolean;
  onPress: () => void;
  label: string;
  testID: string;
};

function ChatRow({ avatar, title, chip = null, preview, time = null, badge = 0, dot = false, divider, onPress, label, testID }: RowProps) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", minHeight: 80, paddingLeft: 16, backgroundColor: pressed ? tokens.bg : tokens.surface })}
    >
      {avatar}
      <View
        style={{
          flex: 1,
          alignSelf: "stretch",
          justifyContent: "center",
          marginLeft: 12,
          paddingRight: 16,
          paddingVertical: 10,
          gap: 2,
          borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
          borderBottomColor: tokens.line,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text variant="body" numberOfLines={1} style={{ flexShrink: 1, fontFamily: sansFont("semibold"), fontSize: 16.5, lineHeight: 21 }}>
            {title}
          </Text>
          {chip ? (
            <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: tokens.radiusChip, backgroundColor: tokens.bg }}>
              <Text variant="caption" tone="text2" maxFontSizeMultiplier={1.4} style={{ fontFamily: sansFont("semibold"), fontSize: 11, lineHeight: 14 }}>
                {chip}
              </Text>
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          {time ? (
            <Text variant="caption" tone="text2" style={TABULAR}>
              {time}
            </Text>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text variant="secondary" tone="text2" numberOfLines={2} style={{ flex: 1, fontSize: 14.5, lineHeight: 19 }}>
            {preview}
          </Text>
          {badge > 0 ? (
            <View
              testID={`${testID}-badge`}
              style={{ minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: tokens.accent, alignItems: "center", justifyContent: "center" }}
            >
              <Text variant="caption" tone="onAccent" maxFontSizeMultiplier={BADGE_MAX_FONT_SCALE} style={[TABULAR, { fontFamily: sansFont("semibold"), fontSize: 12.5, lineHeight: 16 }]}>
                {badge > 99 ? "99+" : String(badge)}
              </Text>
            </View>
          ) : dot ? (
            <View testID={`${testID}-dot`} style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: tokens.accent }} />
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

export function InboxScreen() {
  const { lang, m, t, format } = useLang();
  const { tokens } = useTheme();
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  useRefetchOnFocus();
  const messages = t("messages");
  const admission = t("admission");
  const professions = t("professions");
  const notifications = useNotifications();
  const chat = useChatLatest();
  const evi = useEviEntry();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await client.refetchQueries({ queryKey: ["portal", userKey], type: "active" });
    } finally {
      setRefreshing(false);
    }
  }, [client, userKey]);

  const unread = unreadNotifications(notifications.data);
  const chatUnread = chatHasUnreadFromTeam(notifications.data);
  const latestUpdate = notifications.data?.[0] ?? null;
  const latestMessage = chat.data?.messages[0] ?? null;
  const updatesPreview = latestUpdate ? portalNotificationText(latestUpdate, admission).title : messages.updatesSubline;
  const updatesTime = latestUpdate ? timeLabel(latestUpdate.createdAt, lang) : null;
  const lastText = latestMessage ? latestMessage.body || latestMessage.attachmentLabel || null : null;
  // Своё последнее сообщение подписано «Вы: …»: по превью видно, кто написал последним (Telegram).
  const chatPreview = lastText === null ? messages.chatSubline : latestMessage?.mine ? format(m("inbox.youPrefix"), { text: lastText }) : lastText;
  const chatTime = latestMessage ? timeLabel(latestMessage.createdAt, lang) : null;
  const failed = notifications.status === "error" && notifications.data === undefined ? notifications.error : chat.status === "error" && chat.data === undefined ? chat.error : null;

  const openSection = useOpenSection();
  const rows: Omit<RowProps, "divider">[] = [
    {
      avatar: <ChatAvatar kind="team" size={AVATAR} />,
      title: messages.chatTitle,
      preview: chatPreview,
      time: chatTime,
      dot: chatUnread,
      onPress: () => go("/messages/chat"),
      label: `${messages.chatTitle}. ${chatPreview}${chatUnread ? `. ${m("inbox.chatUnread")}` : ""}`,
      testID: "inbox-chat",
    },
    {
      avatar: <ChatAvatar kind="updates" size={AVATAR} />,
      title: messages.updatesTitle,
      preview: updatesPreview,
      time: updatesTime,
      badge: unread.length,
      onPress: () => go("/messages/updates"),
      label: `${messages.updatesTitle}. ${updatesPreview}${unread.length > 0 ? `. ${format(messages.unreadCount, { count: String(unread.length) })}` : ""}`,
      testID: "inbox-updates",
    },
  ];
  if (evi.shown) {
    rows.push({
      avatar: <ChatAvatar kind="evi" size={AVATAR} />,
      title: professions["evi.name"],
      chip: m("inbox.aiChip"),
      // Переписка с Эви живёт только в памяти разговора, последнего сообщения здесь нет: под именем - кто она, а не приветствие,
      // которое читалось бы как последнее сообщение.
      preview: professions["evi.role"],
      // `from=chats`: стрелка Эви подписана «Чаты» и ведёт сюда, а не в каталог «Профессий». Стек «Профессий» сначала сводится к
      // каталогу: оставшаяся там прежняя Эви не окажется второй в стеке (`shell/open-section.ts`).
      onPress: () => openSection("professions", `${EVI_ROUTE}?from=chats`),
      label: `${professions["evi.name"]}, ${m("inbox.aiChip")}. ${professions["evi.role"]}`,
      testID: "inbox-evi",
    });
  }

  return (
    <Screen topInset={false} tabBar onRefresh={() => void refresh()} refreshing={refreshing}>
      <View style={{ gap: 16 }} testID="inbox-screen">
        <Text variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.2} testID="title-messages" style={{ fontSize: 30, lineHeight: 36, letterSpacing: -0.6 }}>
          {m("shell.tabChats")}
        </Text>
        {failed ? <InlineAlert message={m(loadErrorKey(failed))} retryLabel={m("gate.retry")} onRetry={() => void refresh()} testID="inbox-error" /> : null}
        {/* Список во всю ширину экрана, волосяные линии сверху и снизу (поле экрана 16 снимается). */}
        <View
          accessibilityRole="list"
          accessibilityLabel={messages.listAria}
          style={{ marginHorizontal: -16, backgroundColor: tokens.surface, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tokens.line }}
        >
          {rows.map((row, index) => (
            <EnterItem key={row.testID} index={index}>
              <ChatRow {...row} divider={index < rows.length - 1} />
            </EnterItem>
          ))}
        </View>
        <CaseHelpCard />
      </View>
    </Screen>
  );
}
