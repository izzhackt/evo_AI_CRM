// Части ленты беседы (новый вид 30.11.2026): пузыри, разделитель дня и карточка документа.
// Входящий пузырь - `surface` со скруглением 18 и острым (6) нижним левым углом и лёгкой тенью; свой - цвета текста с текстом цвета
// поверхности и острым нижним правым углом. Время - внутри пузыря справа внизу. Имя отправителя - в первом входящем пузыре группы.
// Приглушённое на своём пузыре берётся из обратной темы (`text2` другой схемы): пузырь сам «обратный», и контраст остаётся честным.
import { ChevronRight, FileText } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import type { OutboxItem, PortalCaseMessage } from "@/domain/inbox-model";
import { timeLabel } from "@/features/inbox/format";
import { go } from "@/features/portal/navigation";
import type { Lang } from "@/i18n";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { tokensFor, useTheme } from "@/theme/ThemeProvider";
import { LinkButton } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/** Раздел «Документы»: документ дела студент смотрит там (адреса самого документа в сообщении нет). */
const DOCUMENTS_ROUTE = "/documents";

const TIME = { fontSize: 11.5, lineHeight: 14, fontVariant: ["tabular-nums" as const], alignSelf: "flex-end" as const };
const BODY = { lineHeight: 22 };

/** Приглушённый цвет на своём (обратном) пузыре. */
function useMutedOnMine(): string {
  const { scheme } = useTheme();
  return tokensFor(scheme === "dark" ? "light" : "dark").text2;
}

function BubbleFrame({ mine, failed = false, children }: { mine: boolean; failed?: boolean; children: ReactNode }) {
  const { tokens, scheme } = useTheme();
  // Неотправленное - светлый пузырь с красной рамкой: красная подпись «Не отправлено» на тёмном пузыре не читалась бы.
  const inverted = mine && !failed;
  return (
    <View style={{ alignItems: mine ? "flex-end" : "flex-start", paddingHorizontal: 10 }}>
      <View
        style={{
          maxWidth: "82%",
          paddingHorizontal: 12,
          paddingTop: 7,
          paddingBottom: 6,
          borderRadius: 18,
          borderBottomLeftRadius: mine ? 18 : 6,
          borderBottomRightRadius: mine ? 6 : 18,
          backgroundColor: inverted ? tokens.text : tokens.surface,
          borderWidth: failed ? 1 : 0,
          borderColor: tokens.error,
          boxShadow: !inverted && scheme !== "dark" ? tokens.shadowCard : undefined,
          gap: 3,
        }}
      >
        {children}
      </View>
    </View>
  );
}

/** Документ в сообщении команды: подпись «Документ: …» карточкой со ссылкой в «Документы». */
function AttachmentCard({ label }: { label: string }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => go(DOCUMENTS_ROUTE)}
      testID="chat-attachment"
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, marginTop: 2, padding: 8, paddingRight: 10, borderRadius: 14, backgroundColor: pressed ? tokens.line : tokens.bg })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: tokens.accentSoft, alignItems: "center", justifyContent: "center" }}>
        <FileText size={18} strokeWidth={1.75} color={tokens.accent} />
      </View>
      {/* Растёт и сжимается от своей ширины (а не от нуля): короткий пузырь не сплющивает подпись. */}
      <Text variant="secondary" numberOfLines={2} style={{ flexGrow: 1, flexShrink: 1, fontFamily: sansFont("semibold"), fontSize: 14.5, lineHeight: 19 }}>
        {label}
      </Text>
      <ChevronRight size={18} strokeWidth={1.75} color={tokens.text2} />
    </Pressable>
  );
}

export function MessageBubble({ message, showAuthor, lang }: { message: PortalCaseMessage; showAuthor: boolean; lang: Lang }) {
  const { tokens } = useTheme();
  const { t, format } = useLang();
  const strings = t("messages");
  const mutedOnMine = useMutedOnMine();
  const mine = message.mine;
  const muted = mine ? mutedOnMine : tokens.text2;
  return (
    <BubbleFrame mine={mine}>
      {showAuthor ? (
        <Text variant="caption" tone="accent" numberOfLines={1} style={{ fontFamily: sansFont("bold"), fontSize: 13, lineHeight: 17 }}>
          {message.authorName}
        </Text>
      ) : null}
      {message.quotedBodyPreview !== null ? (
        <Text variant="caption" style={{ color: muted }}>
          {format(strings.quotedPrefix, { preview: message.quotedBodyPreview })}
        </Text>
      ) : null}
      {message.body !== "" ? (
        <Text variant="body" selectable style={[BODY, { color: mine ? tokens.surface : tokens.text }]}>
          {message.body}
        </Text>
      ) : null}
      {message.attachmentKind === "document" ? <AttachmentCard label={format(strings.attachmentDocument, { label: message.attachmentLabel ?? "—" })} /> : null}
      <Text variant="caption" style={[TIME, { color: muted }]}>
        {timeLabel(message.createdAt, lang)}
      </Text>
    </BubbleFrame>
  );
}

/** Своё сообщение в пути или неотправленное: «Отправляем…» внутри пузыря; у неотправленного «Повторить» и «Удалить» под ним. */
export function OutboxBubble({ item, onRetry, onDiscard }: { item: OutboxItem; onRetry: () => void; onDiscard: () => void }) {
  const { tokens } = useTheme();
  const { m, t } = useLang();
  const strings = t("messages");
  const mutedOnMine = useMutedOnMine();
  const failed = item.status === "failed";
  return (
    <View testID={`outbox-${item.status}`}>
      <BubbleFrame mine failed={failed}>
        <Text variant="body" style={[BODY, { color: failed ? tokens.text : tokens.surface }]}>
          {item.body}
        </Text>
        <Text variant="caption" tone={failed ? "error" : undefined} style={[TIME, failed ? null : { color: mutedOnMine }]}>
          {failed ? m("inbox.failedLabel") : strings.sending}
        </Text>
      </BubbleFrame>
      {failed ? (
        // Ссылки на своей подложке: красный текст прямо на обоях не держит контраст.
        <View style={{ alignSelf: "flex-end", flexDirection: "row", gap: 16, marginTop: 4, marginRight: 10, paddingHorizontal: 12, borderRadius: 14, backgroundColor: tokens.surface }}>
          <LinkButton label={strings.retry} onPress={onRetry} testID="chat-retry" />
          <LinkButton label={m("inbox.discard")} onPress={onDiscard} testID="chat-discard" />
        </View>
      ) : null}
    </View>
  );
}

/** Разделитель дня («Сегодня», «6 сентября»): пилюля на обоях. */
export function DayPill({ label }: { label: string }) {
  const { tokens, scheme } = useTheme();
  return (
    <View style={{ alignItems: "center", paddingVertical: 8 }}>
      <View style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: tokens.radiusChip, backgroundColor: tokens.surface, boxShadow: scheme === "dark" ? undefined : tokens.shadowCard }}>
        <Text variant="caption" tone="text2" style={{ fontFamily: sansFont("semibold"), fontSize: 12.5, lineHeight: 16 }}>
          {label}
        </Text>
      </View>
    </View>
  );
}

/** Подложка для служебного на обоях (более ранние сообщения, пустая лента, загрузка): своя поверхность, а не текст на рисунке. */
export function OnWallpaper({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const { tokens } = useTheme();
  return (
    <View style={{ alignSelf: compact ? "center" : "stretch", alignItems: compact ? "center" : undefined, paddingHorizontal: compact ? 14 : 16, paddingVertical: compact ? 2 : 16, borderRadius: compact ? 16 : 20, backgroundColor: tokens.surface }}>
      {children}
    </View>
  );
}
