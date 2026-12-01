// «Что нового»: лента уведомлений в одном месте под одним названием (#1358). Строка ведёт на свой экран (ответ куратора,
// решение по документу или по комплекту, документы, оплата, чат, «Главная») с подписью ссылки, как у веба (NotificationsView).
// Прочитанным отмечает и нажатие на строку (приложение), и кнопка «Отметить прочитанным» у каждого непрочитанного (веб);
// переход от записи не зависит: экран всё равно открывается (как в вебе). Сбой записи стоит плашкой с «Повторить» ПОД самой
// строкой (не вверху ленты: лента могла уйти вверх, а студент - на другой экран), хранится по уведомлению и читается вслух.
// Сбой «Отметить все» - плашка вверху ленты, как в вебе (markAllReadError); она стоит, пока непрочитано хотя бы одно из тех уведомлений,
// что остались неотмеченными при этой попытке (отметили поодиночке или прочитали на сайте - уходит, новое уведомление её не воскрешает).
// Новый вид (01.12.2026, дизайн-проверка #1634): это цель колокольчика, и экран выглядит как остальные корни. Сверху «‹ Чаты» (или «‹ Назад»,
// когда студент пришёл не из списка: `useInboxBack`) и крупный заголовок, затем одна пилюля «Отметить все» без рамки; каждое уведомление -
// белая карточка `HubCard` без рамки, непрочитанное отмечено точкой и жирным названием (как в «Чатах»), красной рамки нет; «Отметить
// прочитанным» у непрочитанной - серая пилюля. Данные, действия, `testID` и счётчики те же.
import { Bell } from "lucide-react-native";
import { useCallback, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";

import { usePortalApi } from "@/api/PortalApi";
import { useNotifications, useRefetchOnFocus } from "@/api/queries";
import { unreadNotifications } from "@/domain/inbox-model";
import type { StudentPortalNotification } from "@/domain/portal-source";
import { formatPortalDeadline, formatPortalTimestamp, notificationRoute, notificationTargetLabel, portalNotificationText } from "@/domain/presentation";
import { BackRow } from "@/features/hub/controls";
import { HubCard, HubTitle } from "@/features/hub/parts";
import { useInboxBack } from "@/features/inbox/useInboxBack";
import { useNotificationRead } from "@/features/inbox/useNotificationRead";
import { useScreenVisible } from "@/features/inbox/visibility";
import { PillButton } from "@/features/learning/csca/parts";
import { go } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { useTabBarClearance } from "@/shell/useTabBarClearance";
import { useTheme } from "@/theme/ThemeProvider";
import { announce } from "@/ui/a11y";
import { CardSkeleton, EmptyBlock, InlineAlert, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function UpdatesScreen() {
  const { m, t } = useLang();
  const { tokens } = useTheme();
  // Последняя карточка над панелью-капсулой: запас под панель сверх нижней безопасной зоны (как DetailFrame), а не голые 80 pt.
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  useRefetchOnFocus();
  const messages = t("messages");
  const admission = t("admission");
  // Текст строки ленты. Пояснение у сообщения команды в вебе зовёт во «Входящие», а в приложении беседа во вкладке «Чаты»:
  // его заменяет строка приложения (QA 30.11, C1).
  const notificationText = (item: StudentPortalNotification) => {
    const text = portalNotificationText(item, admission);
    return item.eventCode === "case_chat_message" ? { ...text, detail: m("inbox.chatNotificationDetail") } : text;
  };
  const notifications = useNotifications();
  const visible = useScreenVisible();
  // iPhone сам не читает accessibilityRole="alert": сбой записи озвучивается, пока лента на виду.
  const read = useNotificationRead({
    onFailure: (scope) => {
      if (visible) announce(scope === "all" ? admission.markAllReadError : admission.markReadError);
    },
  });
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await client.refetchQueries({ queryKey: ["portal", userKey, "notifications"] });
    } finally {
      setRefreshing(false);
    }
  }, [client, userKey]);

  const items = notifications.data ?? [];
  const unread = unreadNotifications(items);
  const allFailed = unread.some((item) => read.allFailedIds.has(item.notificationId));
  const back = useInboxBack();

  const open = (item: StudentPortalNotification) => {
    // Запись «прочитано» идёт сама; переход её не ждёт, а при сбое плашка остаётся на ленте (она в стеке под экраном).
    if (item.readAt === null) void read.markRead([item], "one");
    go(notificationRoute(item));
  };

  // Верх ленты: «‹ Чаты», крупный заголовок и, пока есть непрочитанные, «Отметить все» со сбоем этой отметки. Они бывают лишь при
  // непрочитанных (`allFailed` считается по ним): без непрочитанных пилюли нет вовсе, и пустой отступ над первой карточкой не встаёт.
  // Нижнее поле 6 к промежутку между карточками (10) даёт те же 16, что между блоками других корней.
  const header = (
    <View style={{ gap: 16, marginBottom: 6 }}>
      <View style={{ marginBottom: -10 }}>
        <BackRow label={back.visibleLabel} accessibilityLabel={back.label} onPress={back.onPress} testID="updates-back" />
      </View>
      <HubTitle testID="title-updates">{messages.updatesTitle}</HubTitle>
      {unread.length > 0 ? (
        <View style={{ gap: 10 }}>
          {allFailed ? <InlineAlert message={admission.markAllReadError} retryLabel={m("gate.retry")} onRetry={() => void read.markRead(unread, "all")} testID="updates-read-error" /> : null}
          <PillButton onGrey label={read.busy ? admission.marking : admission.markAllRead} disabled={read.busy} onPress={() => void read.markRead(unread, "all")} testID="updates-mark-all" />
        </View>
      ) : null}
    </View>
  );
  // Пока ленты нет: загрузка, сбой чтения или «новых уведомлений нет» под тем же верхом.
  const placeholder =
    notifications.data === undefined ? (
      notifications.status === "error" ? (
        <InlineAlert message={messages.updatesUnavailable} retryLabel={m("gate.retry")} onRetry={() => void notifications.refetch()} testID="updates-error" />
      ) : (
        <HubCard style={{ padding: 16 }}>
          <CardSkeleton label={m("state.loading")} lines={4} />
        </HubCard>
      )
    ) : (
      <HubCard style={{ padding: 16 }}>
        <EmptyBlock icon={Bell} title={admission.notificationsEmptyTitle} body={admission.notificationsEmptyBody} />
      </HubCard>
    );

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }} testID="updates-screen">
      <FlatList
        testID="updates-list"
        data={items}
        keyExtractor={(n) => n.notificationId}
        refreshing={refreshing}
        onRefresh={() => void refresh()}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: Math.max(insets.bottom, 16) + clearance, gap: 10 }}
        ListHeaderComponent={header}
        ListEmptyComponent={placeholder}
        renderItem={({ item }) => {
          const isUnread = item.readAt === null;
          const text = notificationText(item);
          const created = formatPortalTimestamp(item.createdAt);
          const due = formatPortalDeadline(item.dueAt);
          const targetLabel = notificationTargetLabel(item, admission);
          const pending = read.isPending(item.notificationId);
          return (
            <HubCard testID={`update-card-${item.notificationId}`} style={{ overflow: "hidden" }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${isUnread ? `${admission.statusNew}: ` : ""}${text.title}${text.detail ? `. ${text.detail}` : ""}${created ? `. ${created}` : ""}${due ? `. ${admission.dueTerm} ${due}` : ""}`}
                accessibilityHint={targetLabel}
                onPress={() => open(item)}
                testID={`update-${item.notificationId}`}
                style={({ pressed }) => ({ minHeight: MIN_TARGET, paddingHorizontal: 16, paddingTop: 16, paddingBottom: isUnread ? 8 : 16, gap: 4, backgroundColor: pressed ? tokens.bg : undefined })}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {/* Точка только у непрочитанной: у прочитанной место под неё не держится, название стоит у левого края, как текст ниже. */}
                  {isUnread ? <View testID={`update-dot-${item.notificationId}`} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tokens.accent }} /> : null}
                  <Text variant="body" bold={isUnread} style={{ flex: 1 }}>
                    {text.title}
                  </Text>
                </View>
                {text.detail ? (
                  <Text variant="secondary" tone="text2">
                    {text.detail}
                  </Text>
                ) : null}
                {created || due ? (
                  <Text variant="caption" tone="text2">
                    {created ?? admission.dateUnavailable}
                    {due ? ` · ${admission.dueTerm} ${due}` : ""}
                  </Text>
                ) : null}
                <Text variant="secondary" tone="accent" bold>
                  {targetLabel}
                </Text>
              </Pressable>
              {isUnread && read.failedIds.has(item.notificationId) ? (
                <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                  <InlineAlert message={admission.markReadError} retryLabel={m("gate.retry")} onRetry={() => void read.markRead([item], "one")} testID={`update-read-error-${item.notificationId}`} />
                </View>
              ) : null}
              {isUnread ? (
                <View style={{ paddingHorizontal: 16, paddingBottom: 16, alignItems: "flex-start" }}>
                  <PillButton
                    label={pending ? admission.marking : admission.markRead}
                    accessibilityLabel={`${pending ? admission.marking : admission.markRead}: ${text.title}`}
                    disabled={pending}
                    onPress={() => void read.markRead([item], "one")}
                    testID={`update-read-${item.notificationId}`}
                  />
                </View>
              ) : null}
            </HubCard>
          );
        }}
      />
    </View>
  );
}
