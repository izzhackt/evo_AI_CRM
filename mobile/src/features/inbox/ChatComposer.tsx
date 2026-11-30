// Поле ввода беседы (новый вид 30.11.2026): капсула с полем и кнопкой эмодзи внутри справа; круглая красная «Отправить» справа от
// капсулы появляется, только когда есть что отправить (одни пробелы - не текст). Скрепки нет: вложений студент не шлёт (как у веба).
// Эмодзи - простая панель из 40 частых значков на месте клавиатуры, без пакетов: значок встаёт в черновик там, где курсор, и не
// выводит текст за предел длины. Нажатие на поле возвращает клавиатуру и закрывает панель.
import { ArrowUp, Keyboard as KeyboardIcon, Smile } from "lucide-react-native";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard, Pressable, StyleSheet, TextInput, View } from "react-native";

import { PORTAL_CASE_MESSAGE_BODY_LIMIT } from "@/domain/inbox-model";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { PressableScale } from "@/ui/motion";
import { Text } from "@/ui/Text";

/** 40 частых значков: лица, руки, сердце и учёба (строка панели - 8 значков). */
export const EMOJI: readonly string[] = [
  "😀", "😂", "😊", "😍", "😘", "😉", "😎", "🤔",
  "😅", "🙂", "😢", "😭", "😡", "😱", "🥳", "😴",
  "🙏", "👍", "👎", "👌", "👏", "🙌", "💪", "🤝",
  "✌️", "👋", "❤️", "🔥", "✨", "🎉", "✅", "❌",
  "⭐", "📄", "📎", "📚", "🎓", "✈️", "🏠", "💬",
];

type Selection = { start: number; end: number };

/** Черновик со значком на месте выделения; `null`, если текст вышел бы за предел длины. */
export function insertEmoji(draft: string, emoji: string, selection: Selection | null): { text: string; caret: number } | null {
  const start = Math.min(selection?.start ?? draft.length, draft.length);
  const end = Math.min(Math.max(selection?.end ?? start, start), draft.length);
  const text = draft.slice(0, start) + emoji + draft.slice(end);
  return text.length > PORTAL_CASE_MESSAGE_BODY_LIMIT ? null : { text, caret: start + emoji.length };
}

export function ChatComposer({
  draft,
  onChangeDraft,
  canSend,
  onSend,
  sendStatus,
  sendError,
  bottomPadding,
}: {
  draft: string;
  onChangeDraft: (next: string) => void;
  canSend: boolean;
  onSend: () => void;
  /** «Отправляем…» / «Сообщение отправлено.» под полем; пусто - строки нет. */
  sendStatus: string;
  /** Сбой отправки над полем; `null` - сбоя нет. */
  sendError: string | null;
  bottomPadding: number;
}) {
  const { tokens } = useTheme();
  const { m, t } = useLang();
  const strings = t("messages");
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const selection = useRef<Selection | null>(null);
  const [panel, setPanel] = useState(false);
  // Панель стоит вместо клавиатуры: «Назад» Android закрывает её, как закрыл бы клавиатуру, а не уводит из беседы с набранным.
  useEffect(() => {
    if (!panel) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setPanel(false);
      return true;
    });
    return () => sub.remove();
  }, [panel]);

  const togglePanel = () => {
    if (panel) {
      setPanel(false);
      input.current?.focus();
      return;
    }
    Keyboard.dismiss();
    setPanel(true);
  };

  const insert = (emoji: string) => {
    const next = insertEmoji(draft, emoji, selection.current);
    if (!next) return;
    selection.current = { start: next.caret, end: next.caret };
    onChangeDraft(next.text);
  };

  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: bottomPadding, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line, backgroundColor: tokens.surface }}>
      {sendError ? (
        <View accessibilityRole="alert" style={{ paddingHorizontal: 4, paddingBottom: 6 }}>
          <Text variant="caption" tone="error" testID="chat-send-error">
            {sendError}
          </Text>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "flex-end", minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: tokens.line, backgroundColor: tokens.bg }}>
          <TextInput
            ref={input}
            testID="chat-input"
            accessibilityLabel={strings.composerLabel}
            accessibilityHint={strings.limitHint}
            placeholder={strings.composerPlaceholder}
            placeholderTextColor={tokens.text2}
            value={draft}
            onChangeText={onChangeDraft}
            onSelectionChange={(event) => {
              selection.current = event.nativeEvent.selection;
            }}
            onFocus={() => setPanel(false)}
            multiline
            maxLength={PORTAL_CASE_MESSAGE_BODY_LIMIT}
            style={{
              flex: 1,
              minHeight: 42,
              maxHeight: 120,
              paddingLeft: 16,
              paddingRight: 4,
              paddingTop: 10,
              paddingBottom: 10,
              color: tokens.text,
              fontFamily: sansFont(),
              fontSize: tokens.sizeBody,
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={panel ? m("inbox.emojiClose") : m("inbox.emojiOpen")}
            accessibilityState={{ expanded: panel }}
            onPress={togglePanel}
            hitSlop={4}
            testID="chat-emoji"
            style={{ width: 44, height: 42, alignItems: "center", justifyContent: "center" }}
          >
            {panel ? <KeyboardIcon size={22} strokeWidth={1.75} color={tokens.text2} /> : <Smile size={22} strokeWidth={1.75} color={tokens.text2} />}
          </Pressable>
        </View>
        {canSend ? (
          <PressableScale accessibilityRole="button" accessibilityLabel={m("inbox.sendLabel")} onPress={onSend} hitSlop={4} testID="chat-send">
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: tokens.accent, alignItems: "center", justifyContent: "center" }}>
              <ArrowUp size={22} strokeWidth={2.25} color={tokens.onAccent} />
            </View>
          </PressableScale>
        ) : null}
      </View>
      {sendStatus ? (
        <Text variant="caption" tone="text2" style={{ marginTop: 4, paddingHorizontal: 4 }} testID="chat-send-status">
          {sendStatus}
        </Text>
      ) : null}
      {panel ? (
        <View testID="chat-emoji-panel" accessibilityLabel={m("inbox.emojiOpen")} style={{ flexDirection: "row", flexWrap: "wrap", paddingTop: 8 }}>
          {EMOJI.map((emoji, index) => (
            <Pressable
              key={emoji}
              accessibilityRole="button"
              accessibilityLabel={emoji}
              onPress={() => insert(emoji)}
              testID={`chat-emoji-${index}`}
              style={({ pressed }) => ({ width: "12.5%", height: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: pressed ? tokens.bg : undefined })}
            >
              <Text maxFontSizeMultiplier={1.2} style={{ fontSize: 26, lineHeight: 32 }}>
                {emoji}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
