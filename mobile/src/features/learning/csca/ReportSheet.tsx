// «Сообщить об ошибке» в задании (контракт §10): до 500 знаков, без имени, не больше 20 в сутки.
// Запрос замораживается один раз на отправку: повтор после обрыва идёт с тем же p_request_id.
// Новый вид (01.12.2026, как окна выбора «Профиля»): лист снизу радиусом 24 с ручкой, затемнение фона токеном темы, кнопки в
// размер кнопок «Учёбы». Нажатие на фон окно не закрывает: набранный текст не теряется случайно.
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { font } from "@/features/hub/parts";
import { reportWrite, sendReport, cscaFailure } from "@/features/learning/csca/api";
import { CSCA_BUTTON } from "@/features/learning/csca/parts";
import { usePortalApi } from "@/api/PortalApi";
import { useLang } from "@/i18n/LangProvider";
import type { FrozenWrite } from "@/lib/rpc";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { TextField } from "@/ui/TextField";
import { Text } from "@/ui/Text";

/** Текст 1..500 знаков после обрезки, без управляющих символов (перевод строки можно). */
export function normalizeReportText(raw: string): string | null {
  const text = raw.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/gu, "").trim();
  return text.length >= 1 && text.length <= 500 ? text : null;
}

/** Сколько знаков в сообщении: пробелы по краям не считаются, как при отправке (веб: счётчик `n/500`). */
export function reportLength(raw: string): number {
  return raw.trim().length;
}

export function ReportSheet({ itemKey, visible, onClose }: { itemKey: string; visible: boolean; onClose: () => void }) {
  const { m, t } = useLang();
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const { transport } = usePortalApi();
  const c = t("csca");
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "limit" | "failed" | "empty">("idle");
  const frozen = useRef<{ text: string; write: FrozenWrite } | null>(null);

  async function send() {
    const normalized = normalizeReportText(text);
    if (!normalized) return setStatus("empty");
    // Тот же текст после сбоя: тот же запрос; изменённый текст это новое сообщение.
    if (frozen.current?.text !== normalized) frozen.current = { text: normalized, write: reportWrite(itemKey, normalized) };
    setStatus("sending");
    try {
      await sendReport(transport, frozen.current.write);
      frozen.current = null;
      setText("");
      setStatus("sent");
    } catch (error) {
      setStatus(cscaFailure(error) === "report_limit" ? "limit" : "failed");
    }
  }

  const message = status === "sent" ? c.reportSent : status === "limit" ? c.reportLimit : status === "failed" ? c.reportFailed : status === "empty" ? c.reportEmpty : null;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: tokens.dialogBackdrop }}>
        <View
          style={{ backgroundColor: tokens.surface, paddingHorizontal: 20, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 12, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}
          testID="report-sheet"
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: tokens.line, marginBottom: 2 }} />
          <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
            {c.reportOpen}
          </Text>
          <TextField label={c.reportLabel} hint={`${c.reportHint} ${reportLength(text)}/500`} value={text} onChangeText={(v) => { setText(v.slice(0, 500)); if (status !== "sending") setStatus("idle"); }} multiline maxLength={500} testID="report-input" />
          {message ? (
            <Text variant="secondary" tone={status === "sent" ? "ok" : "error"} accessibilityRole="alert" testID="report-status">
              {message}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label={status === "sending" ? c.reportSending : c.reportSend} onPress={() => void send()} busy={status === "sending"} disabled={status === "sent"} testID="report-send" style={[CSCA_BUTTON, { flex: 1 }]} />
            <Button variant="ghost" label={status === "sent" ? m("learn.navClose") : c.reportCancel} onPress={() => { setStatus("idle"); onClose(); }} testID="report-cancel" style={[CSCA_BUTTON, { flex: 1 }]} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
