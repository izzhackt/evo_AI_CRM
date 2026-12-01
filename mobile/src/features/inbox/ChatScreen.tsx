// Чат с командой EVO: Telegram-подобная лента, поле ввода всегда над клавиатурой.
// Образец: MessagesThread.tsx (веб #1412). Вложений в веб-чате нет (только подпись
// документа в сообщении команды), поэтому и здесь студент шлёт только текст. Как у веба (PORT-6a): лента названа для читалки
// (`threadAria`), новое входящее объявляется («Новое сообщение от …»), под полем ввода «Отправляем…» и «Сообщение отправлено.»,
// сбой обновления говорит «Не удалось обновить переписку.» с «Повторить».
// Новый вид (30.11.2026): шапка - белая полоса со стрелкой, аватаром и подписью; лента на обоях с узором EVO (`ChatWallpaper`);
// пузыри, разделитель дня и карточка документа - `ChatThreadParts`; поле ввода с эмодзи - `ChatComposer`.
import { ChevronLeft, MessagesSquare } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { OutboxItem, PortalCaseMessage } from "@/domain/inbox-model";
import { ChatAvatar } from "@/features/inbox/ChatAvatar";
import { ChatComposer } from "@/features/inbox/ChatComposer";
import { DayPill, MessageBubble, OnWallpaper, OutboxBubble } from "@/features/inbox/ChatThreadParts";
import { ChatWallpaper } from "@/features/inbox/ChatWallpaper";
import { dayKey, dayLabel } from "@/features/inbox/format";
import { useAnnounceOnAppear } from "@/features/inbox/useAnnounceOnAppear";
import { useChatThread } from "@/features/inbox/useChatThread";
import { useInboxBack } from "@/features/inbox/useInboxBack";
import { useIncomingNotice } from "@/features/inbox/useIncomingNotice";
import { useKeyboardInset } from "@/features/inbox/useKeyboardInset";
import { useLang } from "@/i18n/LangProvider";
import { useTopChromeHeight } from "@/shell/top-chrome";
import { useReportUnsentChat } from "@/shell/unsent-chat";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { announce } from "@/ui/a11y";
import { EmptyBlock, InlineAlert, LinkButton, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

type Entry =
  | { kind: "day"; key: string; label: string }
  /** `groupStart` - первое сообщение подряд идущих от одного автора: отступ сверху и имя отправителя у входящего. */
  | { kind: "message"; key: string; message: PortalCaseMessage; groupStart: boolean }
  | { kind: "outbox"; key: string; item: OutboxItem };

/** Записи по возрастанию времени с разделителями дней; очередь отправки в конце. */
export function buildEntries(messages: readonly PortalCaseMessage[], outbox: readonly OutboxItem[], lang: "ru" | "ky", todayLabel: string, now: string = new Date().toISOString()): Entry[] {
  const out: Entry[] = [];
  const today = dayKey(now);
  let previous: string | null = null;
  const stamped: { at: string; entry: Entry }[] = [
    ...messages.map((message) => ({ at: message.createdAt, entry: { kind: "message", key: `m-${message.sequenceId}`, message, groupStart: true } as Entry })),
    ...outbox.map((item) => ({ at: item.createdAt, entry: { kind: "outbox", key: `o-${item.requestId}`, item } as Entry })),
  ];
  for (const { at, entry } of stamped) {
    const day = dayKey(at);
    if (day !== previous) {
      out.push({ kind: "day", key: `d-${day}`, label: day === today ? todayLabel : dayLabel(at, lang) });
      previous = day;
    }
    if (entry.kind === "message") {
      // Группа рвётся на разделителе дня и на смене стороны или автора.
      const before = out[out.length - 1];
      const sameGroup = before?.kind === "message" && before.message.mine === entry.message.mine && before.message.authorName === entry.message.authorName;
      out.push({ ...entry, groupStart: !sameGroup });
    } else {
      out.push(entry);
    }
  }
  return out;
}

export function ChatScreen() {
  const { lang, m, t, format } = useLang();
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const strings = t("messages");
  const thread = useChatThread();
  const keyboard = useKeyboardInset();
  const topChrome = useTopChromeHeight();
  const [draft, setDraft] = useState("");
  const entries = useMemo(
    () => buildEntries(thread.messages, thread.outbox, lang, strings.dayToday).reverse(),
    [thread.messages, thread.outbox, lang, strings.dayToday],
  );
  const trimmed = draft.trim();
  const canSend = trimmed.length >= 1;
  // Черновик и очередь отправки живут в этом экране: пока в них что-то есть, уход с вкладки «Входящие» его не закрывает (`shell/unsent-chat.ts`).
  useReportUnsentChat(canSend || thread.outbox.length > 0);
  // Статус отправки под полем (веб: `role="status"` у формы): «Отправляем…», затем «Сообщение отправлено.» до следующей отправки. Пока в
  // ленте стоит неотправленное (сбой другой отправки), «отправлено» не показывается и не озвучивается: оно читалось бы как итог всего.
  const sending = thread.outbox.some((item) => item.status === "sending");
  const failedPending = thread.outbox.some((item) => item.status === "failed");
  const confirmed = thread.justSent && !failedPending;
  const sendStatus = sending ? strings.sending : confirmed ? strings.sentStatus : "";
  // Читалка говорит только о том, что случилось на виду: беседа под другой вкладкой молчит (useIncomingNotice, useScreenVisible).
  useIncomingNotice(thread.messages, strings.newMessageNotice, format, { visible: thread.visible, awaitingFresh: thread.awaitingFresh });
  // Подтверждение отправки озвучивается один раз за отправку и только если пришло на виду: вернувшись позже, студент его не услышит.
  const sentHandled = useRef(false);
  useEffect(() => {
    if (!confirmed) {
      sentHandled.current = false;
      return;
    }
    if (sentHandled.current) return;
    sentHandled.current = true;
    if (thread.visible) announce(strings.sentStatus, { queue: true });
  }, [confirmed, thread.visible, strings.sentStatus]);
  // Сбои говорятся читалке сами (веб: `role="alert"` читается, а на iPhone `accessibilityRole="alert"` молчит): один раз за появление.
  useAnnounceOnAppear(thread.query.isError && thread.query.data !== undefined, thread.visible, strings.refreshError);
  useAnnounceOnAppear(thread.sendErrorKey !== null, thread.visible, strings.sendError);
  useAnnounceOnAppear(thread.earlierFailed, thread.visible, strings.loadEarlierError);

  const submit = () => {
    if (thread.send(draft)) setDraft("");
  };

  const back = useInboxBack();

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? topChrome : 0}
      style={{ flex: 1, backgroundColor: tokens.surface, paddingBottom: keyboard > 0 ? keyboard + insets.bottom : 0 }}
      testID="chat-screen"
    >
      {/* Шапка - первое в экране, без своего отступа сверху: над ней только полоса строки состояния, которую оболочка на беседе
          красит тем же `surface` (`app/(app)/_layout.tsx`, `safe-top`). Снизу одна волосяная линия `line`, как над полем ввода. */}
      <View
        testID="chat-header"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 4,
          paddingRight: 16,
          paddingVertical: 6,
          backgroundColor: tokens.surface,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: tokens.line,
        }}
      >
        <Pressable accessibilityRole="button" accessibilityLabel={back.label} onPress={back.onPress} testID="chat-back" hitSlop={4} style={{ width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" }}>
          <ChevronLeft size={28} strokeWidth={2} color={tokens.text} />
        </Pressable>
        <ChatAvatar kind="team" size={42} />
        <View style={{ flex: 1, marginLeft: 2 }}>
          <Text variant="body" accessibilityRole="header" numberOfLines={1} style={{ fontFamily: sansFont("bold"), fontSize: 17, lineHeight: 22 }}>
            {strings.chatTitle}
          </Text>
          <Text variant="caption" tone="text2" numberOfLines={1}>
            {strings.chatSubline}
          </Text>
        </View>
      </View>

      {thread.awaitState === "awaiting_student" ? (
        <View accessibilityRole="alert" style={{ paddingHorizontal: 16, paddingVertical: 10, backgroundColor: tokens.accentSoft }} testID="chat-awaiting">
          <Text variant="secondary">{strings.awaitingYou}</Text>
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
        <ChatWallpaper />
        {thread.query.data === undefined && thread.query.status === "error" ? (
          <View style={{ padding: 16 }}>
            <InlineAlert message={`${strings.unavailable}`} retryLabel={m("gate.retry")} onRetry={() => void thread.query.refetch()} testID="chat-error" />
          </View>
        ) : thread.query.data === undefined ? (
          <View style={{ padding: 16 }}>
            <OnWallpaper compact>
              <Text variant="secondary" tone="text2" accessibilityLiveRegion="polite" style={{ paddingVertical: 4 }}>
                {m("state.loading")}
              </Text>
            </OnWallpaper>
          </View>
        ) : entries.length === 0 ? (
          <View style={{ padding: 16 }}>
            <OnWallpaper>
              <EmptyBlock icon={MessagesSquare} title={strings.emptyTitle} body={strings.emptyBody} />
            </OnWallpaper>
          </View>
        ) : (
          <FlatList
            testID="chat-list"
            accessibilityLabel={strings.threadAria}
            inverted
            data={entries}
            keyExtractor={(e) => e.key}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={{ paddingVertical: 8 }}
            ListFooterComponent={
              thread.hasEarlier ? (
                <View style={{ alignItems: "center", paddingVertical: 8 }}>
                  <OnWallpaper compact>
                    <LinkButton label={thread.earlierBusy ? strings.loadingEarlier : strings.loadEarlier} onPress={() => void thread.loadEarlier()} testID="chat-earlier" />
                    {thread.earlierFailed ? (
                      <Text variant="caption" tone="error" accessibilityRole="alert" style={{ paddingBottom: 6 }}>
                        {strings.loadEarlierError}
                      </Text>
                    ) : null}
                  </OnWallpaper>
                </View>
              ) : undefined
            }
            renderItem={({ item }) => {
              if (item.kind === "day") return <DayPill label={item.label} />;
              if (item.kind === "outbox") {
                return (
                  <View style={{ paddingTop: 6 }}>
                    <OutboxBubble item={item.item} onRetry={() => thread.retry(item.item.requestId)} onDiscard={() => thread.discard(item.item.requestId)} />
                  </View>
                );
              }
              // Внутри группы пузыри стоят плотно, между группами - шире (как в Telegram).
              return (
                <View style={{ paddingTop: item.groupStart ? 8 : 2 }}>
                  <MessageBubble message={item.message} showAuthor={item.groupStart && !item.message.mine} lang={lang} />
                </View>
              );
            }}
          />
        )}
      </View>

      {thread.query.isError && thread.query.data !== undefined ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 6 }}>
          <InlineAlert message={strings.refreshError} retryLabel={strings.retry} onRetry={() => void thread.query.refetch()} testID="chat-refresh-error" />
        </View>
      ) : null}

      <ChatComposer
        draft={draft}
        onChangeDraft={setDraft}
        canSend={canSend}
        onSend={submit}
        sendStatus={sendStatus}
        sendError={thread.sendErrorKey ? strings.sendError : null}
        bottomPadding={keyboard > 0 ? 8 : Math.max(insets.bottom, 8)}
      />
    </KeyboardAvoidingView>
  );
}
