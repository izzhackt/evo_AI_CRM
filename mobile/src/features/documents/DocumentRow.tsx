// Строка чек-листа, новый вид (вариант B «Живой EVO», 30.11.2026): карточка с миниатюрой образца, названием, одной
// серой строкой и круглой кнопкой справа. Статус строка не повторяет: его называет заголовок группы. Замечание куратора,
// полная подсказка, образец и способы загрузки - в листе «Как добавить файл» (SourceSheet), один вход загрузки на строку
// (#1361). Строки «исправить» лежат на тёплой карточке, и кнопка у них красная. Миниатюра открывает справку «Пример»
// (веб: DocumentGuide.tsx); принятый документ заменить нельзя - справа «Скачать».
// Правки QA (30.11.2026): у непринятого документа со сроком серая строка - срок («До …», просроченный - тёплым); образец в
// миниатюре только у незагруженного (это «что загрузить»), у загруженного - нейтральный значок файла, чтобы образец не
// выглядел своим файлом.
// 10.12.2026 (владелец): причина исправления видна прямо в карточке, как на сайте (блок «Что нужно исправить», веб:
// DocumentsView.tsx `.pt-doc-rework`), и нажимается вся карточка: у непринятого она открывает лист загрузки (тот же, что
// круглая кнопка), у принятого - справку «Пример» со «Скачать». Миниатюра и круглая кнопка внутри карточки работают
// по-прежнему, для VoiceOver карточка не группирует их (те же действия у кнопок).
import { randomUUID } from "expo-crypto";
import { Download, Upload } from "lucide-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Linking, Platform, Pressable, View } from "react-native";
import { documentKindHint } from "@web/lib/portal/document-catalog";

import { usePortalApi } from "@/api/PortalApi";
import { useInvalidateAfterUpload } from "@/api/queries";
import { documentReviewText, documentStatusLabel, documentStatusTone, type PickSource } from "@/domain/documents-model";
import type { StudentPortalDocument } from "@/domain/portal-source";
import { formatPortalDeadline } from "@/domain/presentation";
import { documentDue, firstSentence, groupOf } from "@/features/documents/checklist-groups";
import { DocumentGuideButton, guideFor, type GuideAction, type GuideHandle } from "@/features/documents/DocumentGuide";
import { DocumentThumb, RoundButton } from "@/features/documents/DocumentsParts";
import { downloadFile, type DownloadErrorKey } from "@/features/documents/download";
import type { DocumentsIo } from "@/features/documents/io";
import { SourceSheet } from "@/features/documents/SourceSheet";
import { UploadController, type UploadErrorKey } from "@/features/documents/upload-controller";
import { tint } from "@/features/learning/csca/tint";
import { useLang } from "@/i18n/LangProvider";
import type { MobileStringKey } from "@/i18n";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { LinkButton } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

type Notice = Readonly<{ kind: "camera"; canAskAgain: boolean }> | Readonly<{ kind: "pick" }> | Readonly<{ kind: "download"; error: DownloadErrorKey }> | null;

/** Миниатюра строки: 54×70, как лист документа. */
const THUMB = { width: 54, height: 70, radius: 10 } as const;

export function DocumentRow({ document, io, now, country = null }: { document: StudentPortalDocument; io: DocumentsIo; /** «Сейчас» по часам сервера (`useHomeNow` экрана): срок «просрочено» меняется, когда время проходит, а не при случайной перерисовке. */ now: Date; /** Страна дела строки: по ней справка «Пример» берёт образцы страны. */ country?: string | null }) {
  const { lang, m, t, format } = useLang();
  const { tokens, scheme } = useTheme();
  const api = usePortalApi();
  const invalidate = useInvalidateAfterUpload();
  const strings = t("admission");
  const [controller] = useState(() => new UploadController(document.documentSlotId, io.createUploadSend(api.portalBaseUrl, api.getAccessToken, api.refreshAccessToken), randomUUID, invalidate));
  const upload = useSyncExternalStore(controller.subscribe, controller.getState);
  const [sheet, setSheet] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [downloading, setDownloading] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const guideHandle = useRef<GuideHandle>(null);

  const id = document.documentSlotId;
  const busy = upload.status === "uploading" || upload.status === "confirming";
  const group = groupOf(document.status);
  const fix = group === "fix";
  const approved = document.status === "approved";
  const status = documentStatusLabel(document.status, strings);
  const guide = guideFor(document.requirementLabel, document.requirementKey, lang, country);
  // Своя инструкция куратора важнее общей подсказки (веб: DocumentsView.tsx). В строке - первая фраза, целиком - в листе.
  const hint = document.instructions ?? documentKindHint({ requirementKey: document.requirementKey, label: document.requirementLabel }, lang);
  const uploadedOn = document.documentVersionId ? formatPortalDeadline(document.submittedAt) : null;
  // Срок по часам сервера (как «просрочено» на «Главной»; `now` приходит с экрана, часов при отрисовке здесь нет): у непринятого он важнее
  // даты загрузки и подсказки.
  const deadline = formatPortalDeadline(document.deadline);
  const due = deadline ? documentDue(document, now.getTime()) : null;
  const dueLine = deadline && due?.inRow ? format(m(due.overdue ? "docs.overdue" : "docs.dueBy"), { date: deadline }) : null;
  const line = dueLine ?? (uploadedOn ? format(m("docs.uploadedOn"), { date: uploadedOn }) : hint ? firstSentence(hint) : null);
  const fileLabel = document.originalFilename ?? strings.lastFileFallback;
  const text = (key: UploadErrorKey | DownloadErrorKey): string => (key.startsWith("docs.") ? m(key as MobileStringKey) : (strings as Record<string, string>)[key] ?? strings.errorUnavailable);

  const runPick = useCallback(
    async (source: PickSource) => {
      setNotice(null);
      const outcome = await io.pick(source);
      if (outcome.kind === "picked") controller.select(outcome.file);
      else if (outcome.kind === "denied") setNotice({ kind: "camera", canAskAgain: outcome.canAskAgain });
      else if (outcome.kind === "failed") setNotice({ kind: "pick" });
    },
    [io, controller],
  );
  // iOS не показывает следующее окно (системный выбор, справку, просмотр файла), пока закрывается лист: ждём onDismiss
  // (запасной таймер на случай, если он не пришёл).
  const flush = useCallback(() => {
    const run = pending.current;
    pending.current = null;
    run?.();
  }, []);
  const closeThen = (run: () => void) => {
    pending.current = run;
    setSheet(false);
    if (Platform.OS === "ios") setTimeout(flush, 700);
    else flush();
  };

  const onDownload = async () => {
    if (!document.documentVersionId || downloading) return;
    setDownloading(true);
    setNotice(null);
    const mime = document.declaredMimeType ?? "application/pdf";
    const result = await downloadFile(io.createDownloadDeps(api.portalBaseUrl, api.getAccessToken, api.refreshAccessToken), { kind: "version", versionId: document.documentVersionId }, document.originalFilename ?? "document", mime);
    if (result.ok) {
      try {
        await io.openLocalFile(result.uri, mime);
      } catch {
        setNotice({ kind: "download", error: "docs.downloadFailed" });
      }
    } else {
      setNotice({ kind: "download", error: result.error });
    }
    setDownloading(false);
  };

  // Главное действие справки «Пример»: у принятого «Скачать», у остальных «Загрузить» / «Заменить» (открывает лист загрузки).
  const guideAction: GuideAction | null = approved
    ? document.documentVersionId
      ? { label: strings.downloadButton, accessibilityLabel: format(strings.downloadAria, { name: fileLabel }), onPress: () => void onDownload(), testID: `guide-download-${id}`, kind: "download" as const }
      : null
    : busy
      ? null
      : { label: document.documentVersionId ? strings.replaceButton : strings.uploadButton, onPress: () => setSheet(true), testID: `guide-upload-${id}` };

  const feedback =
    upload.status === "uploading"
      ? format(m("docs.progress"), { percent: String(upload.progress) })
      : upload.status === "confirming"
        ? strings.uploadConfirming
        : upload.status === "success"
          ? format(strings.uploadSuccess, { name: upload.fileName })
          : upload.status === "cancelled"
            ? m("docs.uploadCancelled")
            : upload.status === "error"
              ? text(upload.error)
              : notice?.kind === "camera"
                ? m("docs.cameraDenied")
                : notice?.kind === "pick"
                  ? m("docs.errorPick")
                  : notice?.kind === "download"
                    ? text(notice.error)
                    : downloading
                      ? m("docs.downloading")
                      : null;
  const feedbackIsError = upload.status === "error" || (upload.status === "idle" && notice !== null);
  const retry = upload.status === "error" && upload.retryable;
  const settings = notice?.kind === "camera" && !notice.canAskAgain;
  const extra = busy || feedback !== null || retry || upload.status === "cancelled" || settings;

  // Причина исправления - в карточке, как на сайте (только у строки «исправить»: у принятой старой причины не показываем).
  const reworkReason = fix ? document.reworkReason : null;
  // Нажатие на карточку: у непринятого - лист загрузки, у принятого - справка «Пример» со «Скачать»; во время загрузки - ничего.
  const cardPressable = approved ? guide !== null : !busy;
  const onCardPress = () => {
    if (approved) guideHandle.current?.open();
    else if (!busy) setSheet(true);
  };

  // Образец - «что загрузить», поэтому он только у незагруженного; у загруженного нейтральный значок файла (миниатюра всё так же
  // открывает справку «Пример»).
  const thumb = <DocumentThumb guide={group === "missing" ? guide : null} base={api.portalBaseUrl} width={THUMB.width} height={THUMB.height} radius={THUMB.radius} testID={`thumb-${id}`} />;

  return (
    // Тёплая карточка «исправить» - оттенок warn поверх белого листа (оттенок рассчитан на поверхность карточки).
    <View style={{ borderRadius: 18, backgroundColor: tokens.surface, boxShadow: scheme === "light" && !fix ? tokens.shadowCard : undefined }}>
      <Pressable
        testID={`document-${id}`}
        accessible={false}
        disabled={!cardPressable}
        onPress={onCardPress}
        style={({ pressed }) => ({
          borderRadius: 18,
          padding: 11,
          gap: 10,
          backgroundColor: fix ? tint(tokens.warn, 8) : tokens.surface,
          borderWidth: fix ? 1 : 0,
          borderColor: fix ? tint(tokens.warn, 30) : undefined,
          transform: [{ scale: pressed ? tokens.pressScale : 1 }],
        })}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {guide ? (
            <DocumentGuideButton
              label={document.requirementLabel}
              requirementKey={document.requirementKey}
              country={country}
              statusLabel={status}
              statusTone={documentStatusTone(document.status)}
              action={guideAction}
              io={io}
              testID={`guide-${id}`}
              handle={guideHandle}
              triggerStyle={{ borderRadius: THUMB.radius }}
            >
              {thumb}
            </DocumentGuideButton>
          ) : (
            thumb
          )}
          <View style={{ flex: 1, gap: 3 }}>
            <Text variant="body" accessibilityRole="header" style={{ fontSize: 16, lineHeight: 21, fontFamily: sansFont("semibold") }}>
              {document.requirementLabel}
            </Text>
            {line ? (
              <Text variant="secondary" tone="text2" numberOfLines={2} style={[{ fontSize: 13.5, lineHeight: 18, fontVariant: ["tabular-nums"] }, dueLine && due?.overdue ? { color: tokens.warn } : null]} testID={`line-${id}`}>
                {line}
              </Text>
            ) : null}
          </View>
          {approved ? (
            document.documentVersionId ? (
              <RoundButton icon={Download} label={format(strings.downloadAria, { name: fileLabel })} busy={downloading} onPress={() => void onDownload()} testID={`download-${id}`} />
            ) : null
          ) : (
            <RoundButton
              icon={Upload}
              red={fix}
              label={format(m(document.documentVersionId ? "docs.replaceAria" : "docs.uploadAria"), { name: document.requirementLabel })}
              busy={busy}
              onPress={() => setSheet(true)}
              testID={`upload-${id}`}
            />
          )}
        </View>

        {reworkReason ? (
          <View
            accessible
            accessibilityLabel={`${strings.reworkTitle}: ${reworkReason}`}
            testID={`reason-${id}`}
            style={{ paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: tokens.warn, gap: 2 }}
          >
            <Text variant="caption" bold>
              {strings.reworkTitle}
            </Text>
            <Text variant="secondary" tone="text2">
              {reworkReason}
            </Text>
          </View>
        ) : null}

        {extra ? (
          <View style={{ gap: 6 }}>
            {busy ? (
              <View accessible accessibilityRole="progressbar" accessibilityLabel={strings.uploadingButton} accessibilityValue={upload.status === "uploading" ? { min: 0, max: 100, now: upload.progress } : undefined} style={{ height: 6, borderRadius: 3, backgroundColor: tokens.skeleton, overflow: "hidden" }}>
                <View style={{ width: `${upload.status === "uploading" ? upload.progress : 100}%`, height: 6, backgroundColor: tokens.accent }} />
              </View>
            ) : null}
            {feedback ? (
              <Text variant="caption" accessibilityRole={feedbackIsError ? "alert" : undefined} accessibilityLiveRegion="polite" tone={feedbackIsError ? "error" : upload.status === "success" ? "ok" : "text2"} testID={`feedback-${id}`}>
                {feedback}
              </Text>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              {busy ? <Button variant="ghost" label={m("docs.cancelUpload")} onPress={() => controller.cancel()} testID={`cancel-${id}`} /> : null}
              {retry ? <Button variant="ghost" label={strings.retryUploadButton} onPress={() => controller.retry()} testID={`retry-${id}`} /> : null}
              {upload.status === "cancelled" ? <Button variant="ghost" label={m("docs.resumeUpload")} onPress={() => controller.retry()} testID={`resume-${id}`} /> : null}
              {settings ? <LinkButton label={m("docs.openSettings")} onPress={() => void Linking.openSettings()} testID={`settings-${id}`} /> : null}
            </View>
          </View>
        ) : null}
      </Pressable>
      <SourceSheet
        visible={sheet}
        title={document.requirementLabel}
        status={{ label: status, tone: documentStatusTone(document.status) }}
        decision={documentReviewText(document, strings)}
        reason={fix ? document.reworkReason : null}
        nextAction={document.nextAction}
        deadline={deadline}
        overdue={due?.overdue ?? false}
        replacing={document.documentVersionId !== null}
        hint={hint}
        guide={guide}
        onOpenSample={() => closeThen(() => guideHandle.current?.open())}
        download={
          document.documentVersionId
            ? { label: downloading ? m("docs.downloading") : strings.downloadButton, accessibilityLabel: format(strings.downloadAria, { name: fileLabel }), fileName: fileLabel, busy: downloading, onPress: () => closeThen(() => void onDownload()), testID: `download-${id}` }
            : null
        }
        onPick={(source) => closeThen(() => void runPick(source))}
        onClose={() => setSheet(false)}
        onDismissed={flush}
      />
    </View>
  );
}
