// Лист «Как добавить файл» - единственный вход загрузки у строки чек-листа (#1361). Новый вид (вариант B, 30.11.2026):
// шапка - название документа и круглая «Закрыть»; у документа «исправить» замечание куратора в тёплой плашке; образец с
// подписью «Пример» (нажатие открывает полную справку «Пример») и полная подсказка с форматом; «Снять камерой» красной
// кнопкой, «Фото из галереи» и «Выбрать файл» в ряд. Загруженный файл скачивается отсюда же.
// Правки QA (30.11.2026): под названием статус словом (у отклонённого «Отклонён», группа его не называет), срок (просроченный -
// тёплым) и «Решение EVO», если оно не повторяет статус; у загруженного над способами заголовок «Заменить файл»; рамка образца
// по пропорциям картинки.
import { AlertTriangle, Camera, Download, Image as ImageIcon, Paperclip, X, type LucideIcon } from "lucide-react-native";
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DocumentGuideView } from "@web/lib/portal/document-guides";

import { usePortalApi } from "@/api/PortalApi";
import type { PickSource, PortalTone } from "@/domain/documents-model";
import { DocumentThumb, sampleFrame } from "@/features/documents/DocumentsParts";
import { tint } from "@/features/learning/csca/tint";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { StatusPill } from "@/ui/StatusPill";
import { Text } from "@/ui/Text";

export type SheetDownload = Readonly<{ label: string; accessibilityLabel: string; fileName: string; busy: boolean; onPress: () => void; testID: string }>;

/** Место под образец: портретная страница встаёт по высоте, альбомная и схема - по ширине. */
const SAMPLE_BOX = { width: 112, height: 140 } as const;

type Props = {
  visible: boolean;
  title: string;
  /** Статус документа словом и тоном: группа списка «Нужно исправить» не отличает «исправить» от «отклонён». */
  status?: Readonly<{ label: string; tone: PortalTone }> | null;
  /** «Решение EVO» словом; `null`, если его нет или оно повторяет статус (documentReviewText). */
  decision?: string | null;
  /** Замечание куратора у документа «исправить». */
  reason?: string | null;
  nextAction?: string | null;
  /** Срок готовой строкой (дата по Бишкеку). */
  deadline?: string | null;
  /** Срок прошёл, а файл ещё ждут от студента (documentDue): вместо «Срок …» тёплое «Просрочено, срок был …». */
  overdue?: boolean;
  /** Файл уже загружен: новый заменит его, над способами заголовок «Заменить файл». */
  replacing?: boolean;
  /** Полная подсказка: своя инструкция куратора или общая подсказка документа. */
  hint?: string | null;
  /** Справка «Пример» документа: есть - блок образца, нажатие открывает её; нет - только подсказка. */
  guide?: DocumentGuideView | null;
  onOpenSample?: () => void;
  download?: SheetDownload | null;
  onPick: (source: PickSource) => void;
  onClose: () => void;
  onDismissed: () => void;
};

function SheetButton({ icon: Icon, label, onPress, primary = false, testID }: { icon: LucideIcon; label: string; onPress: () => void; primary?: boolean; testID: string }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        flex: primary ? undefined : 1,
        minHeight: primary ? 52 : 50,
        borderRadius: primary ? 16 : 15,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        backgroundColor: primary ? tokens.accent : tokens.surface,
        borderWidth: primary ? 0 : 1,
        borderColor: tokens.line,
        transform: [{ scale: pressed ? tokens.pressScale : 1 }],
      })}
    >
      <Icon size={18} strokeWidth={2} color={primary ? tokens.onAccent : tokens.text} />
      <Text variant="body" tone={primary ? "onAccent" : "text"} style={{ flexShrink: 1, fontSize: 16, lineHeight: 21, fontFamily: sansFont("semibold") }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function SourceSheet({
  visible,
  title,
  status = null,
  decision = null,
  reason = null,
  nextAction = null,
  deadline = null,
  overdue = false,
  replacing = false,
  hint = null,
  guide = null,
  onOpenSample,
  download = null,
  onPick,
  onClose,
  onDismissed,
}: Props) {
  const { tokens } = useTheme();
  const { m, t, format } = useLang();
  const strings = t("admission");
  const api = usePortalApi();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const frame = guide ? sampleFrame(guide, api.portalBaseUrl, SAMPLE_BOX) : null;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} onDismiss={onDismissed} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end", alignItems: "center" }}>
        <Pressable accessibilityLabel={m("docs.pickCancel")} accessibilityRole="button" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: tokens.dialogBackdrop }]} />
        <View testID="source-sheet" style={{ width: Math.min(width, 640), maxHeight: height * 0.92, backgroundColor: tokens.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
          <ScrollView bounces={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 16 }}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: tokens.line }} />
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
              <View style={{ flex: 1, gap: 8 }}>
                <Text variant="title" accessibilityRole="header" style={{ fontSize: 22, lineHeight: 27, fontFamily: sansFont("bold") }}>
                  {title}
                </Text>
                {status || deadline ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10, rowGap: 6 }}>
                    {status ? <StatusPill label={status.label} tone={status.tone} testID="source-sheet-status" /> : null}
                    {deadline ? (
                      <Text variant="secondary" tone="text2" style={[{ fontVariant: ["tabular-nums"] }, overdue ? { color: tokens.warn } : null]} testID="source-sheet-deadline">
                        {overdue ? format(m("docs.overdue"), { date: deadline }) : `${strings.deadlineTerm} ${deadline}`}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {decision ? (
                  <Text variant="secondary" tone="text2" testID="source-sheet-decision">
                    {strings.decisionTerm} {decision}
                  </Text>
                ) : null}
              </View>
              {/* Круг 40 pt и запас по 2 pt вокруг: цель нажатия 44 pt. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={strings.guideClose}
                onPress={onClose}
                hitSlop={2}
                testID="pick-cancel"
                style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, backgroundColor: tokens.bg, alignItems: "center", justifyContent: "center", transform: [{ scale: pressed ? tokens.pressScale : 1 }] })}
              >
                <X size={20} strokeWidth={2} color={tokens.text} />
              </Pressable>
            </View>

            {reason ? (
              <View
                accessible
                accessibilityLabel={`${strings.reworkTitle}: ${reason}`}
                testID="source-sheet-reason"
                style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 12, borderRadius: 14, backgroundColor: tint(tokens.warn, 9), borderWidth: 1, borderColor: tint(tokens.warn, 30) }}
              >
                <AlertTriangle size={18} strokeWidth={2} color={tokens.warn} />
                <Text variant="secondary" style={{ flex: 1 }}>
                  {reason}
                </Text>
              </View>
            ) : null}
            {nextAction ? (
              <Text variant="secondary">
                <Text variant="secondary" bold>
                  {strings.nextStepLabel}
                </Text>{" "}
                {nextAction}
              </Text>
            ) : null}

            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 14 }}>
              {guide && frame ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={format(strings.guideButtonAria, { name: title })}
                  onPress={onOpenSample}
                  testID="source-sheet-sample"
                  style={({ pressed }) => ({ alignItems: "center", gap: 6, transform: [{ scale: pressed ? tokens.pressScale : 1 }] })}
                >
                  <DocumentThumb guide={guide} base={api.portalBaseUrl} width={frame.width} height={frame.height} radius={12} full drawn testID="source-sheet-thumb" />
                  <Text variant="caption" tone="text2" bold>
                    {strings.guideButton}
                  </Text>
                </Pressable>
              ) : null}
              <View style={{ flex: 1, gap: 8 }}>
                {hint ? (
                  <Text variant="secondary" style={{ lineHeight: 21 }} testID="source-sheet-hint">
                    {hint}
                  </Text>
                ) : null}
                <Text variant="caption" tone="text2">
                  {strings.uploadHint}
                </Text>
              </View>
            </View>

            <View style={{ gap: 10 }}>
              {replacing ? (
                <Text variant="body" accessibilityRole="header" style={{ fontSize: 17, lineHeight: 22, fontFamily: sansFont("bold") }} testID="source-sheet-replace">
                  {m("docs.replaceTitle")}
                </Text>
              ) : null}
              <SheetButton primary icon={Camera} label={m("docs.pickCamera")} onPress={() => onPick("camera")} testID="pick-camera" />
              <View style={{ flexDirection: "row", gap: 10 }}>
                <SheetButton icon={ImageIcon} label={m("docs.pickPhoto")} onPress={() => onPick("photo")} testID="pick-photo" />
                <SheetButton icon={Paperclip} label={m("docs.pickFiles")} onPress={() => onPick("file")} testID="pick-file" />
              </View>
            </View>

            {download ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: tokens.line }}>
                <Text variant="secondary" tone="text2" numberOfLines={1} style={{ flex: 1 }}>
                  {download.fileName}
                </Text>
                <Button variant="ghost" icon={Download} label={download.label} accessibilityLabel={download.accessibilityLabel} busy={download.busy} onPress={download.onPress} testID={download.testID} />
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
