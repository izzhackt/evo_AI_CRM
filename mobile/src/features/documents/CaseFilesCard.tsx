// «Договор и чеки»: свои файлы дела, только чтение (веб: CaseFilesCard.tsx, миграция 352).
// Скачивание: bearer-маршрут /api/portal/case-files/{вид}/{id}/download. Нет файлов: блока нет. Новый вид (30.11.2026):
// заголовок группы со счётчиком и строки карточками, как у чек-листа; «Скачать» - круглая кнопка справа.
import { Download, FileText } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { usePortalApi } from "@/api/PortalApi";
import type { StudentPortalCaseFile } from "@/domain/portal-source";
import { formatPortalTimestamp } from "@/domain/presentation";
import { DocumentGuideButton } from "@/features/documents/DocumentGuide";
import { RoundButton, SectionHead } from "@/features/documents/DocumentsParts";
import { downloadFile, type DownloadErrorKey } from "@/features/documents/download";
import type { DocumentsIo } from "@/features/documents/io";
import { useLang } from "@/i18n/LangProvider";
import type { MobileStringKey } from "@/i18n";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { StatusPill } from "@/ui/StatusPill";
import { Text } from "@/ui/Text";

function CaseFileRow({ file, io }: { file: StudentPortalCaseFile; io: DocumentsIo }) {
  const { m, t, format } = useLang();
  const { tokens, scheme } = useTheme();
  const api = usePortalApi();
  const strings = t("admission");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DownloadErrorKey | null>(null);
  const added = formatPortalTimestamp(file.addedAt);
  const title = file.kind === "contract" ? strings.caseFileContract : strings.caseFileReceipt;

  const open = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await downloadFile(io.createDownloadDeps(api.portalBaseUrl, api.getAccessToken, api.refreshAccessToken), { kind: "case-file", fileKind: file.kind, fileId: file.fileId }, file.originalFilename, file.declaredMimeType);
    if (result.ok) {
      try {
        await io.openLocalFile(result.uri, file.declaredMimeType);
      } catch {
        setError("docs.downloadFailed");
      }
    } else {
      setError(result.error);
    }
    setBusy(false);
  };

  return (
    <View testID={`case-file-${file.kind}-${file.fileId}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 11, borderRadius: 18, backgroundColor: tokens.surface, boxShadow: scheme === "light" ? tokens.shadowCard : undefined }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: tokens.accentSoft, alignItems: "center", justifyContent: "center" }}>
        <FileText size={20} strokeWidth={1.75} color={tokens.accent} />
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <Text variant="body" style={{ fontSize: 16, lineHeight: 21, fontFamily: sansFont("semibold") }}>
          {title}
        </Text>
        {/* Статус чека и «Пример» одной строкой под названием (у договора статуса нет). Страны у договора и чека нет, как на вебе. */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          {file.kind === "contract" ? null : <StatusPill label={file.kind === "receipt" ? strings.caseFileReceiptAttached : strings.caseFileReceiptPending} tone={file.kind === "receipt" ? "ok" : "neutral"} />}
          <DocumentGuideButton
            label={title}
            requirementKey={file.kind === "contract" ? "contract" : file.kind}
            statusLabel={file.kind === "contract" ? null : file.kind === "receipt" ? strings.caseFileReceiptAttached : strings.caseFileReceiptPending}
            statusTone={file.kind === "receipt" ? "ok" : "neutral"}
            action={{ label: strings.downloadButton, accessibilityLabel: format(strings.downloadAria, { name: file.originalFilename }), onPress: () => void open(), testID: `guide-download-${file.kind}-${file.fileId}`, kind: "download" as const }}
            io={io}
            testID={`guide-${file.kind}-${file.fileId}`}
          />
        </View>
        <Text variant="secondary" tone="text2" style={{ fontSize: 13.5, lineHeight: 18, fontVariant: ["tabular-nums"] }}>
          {file.originalFilename}
          {added ? ` · ${added}` : ""}
        </Text>
        {error ? (
          <Text variant="caption" tone="error" accessibilityRole="alert">
            {error.startsWith("docs.") ? m(error as MobileStringKey) : (strings as Record<string, string>)[error] ?? strings.errorUnavailable}
          </Text>
        ) : null}
      </View>
      <RoundButton icon={Download} label={format(strings.downloadAria, { name: file.originalFilename })} busy={busy} onPress={() => void open()} testID={`case-file-download-${file.kind}-${file.fileId}`} />
    </View>
  );
}

export function CaseFilesCard({ files, io }: { files: readonly StudentPortalCaseFile[]; io: DocumentsIo }) {
  const { t } = useLang();
  const strings = t("admission");
  if (files.length === 0) return null;
  return (
    <View testID="case-files" style={{ gap: 10 }}>
      <SectionHead title={strings.caseFilesTitle} count={files.length} />
      <Text variant="secondary" tone="text2" style={{ paddingHorizontal: 4 }}>
        {strings.caseFilesLead}
      </Text>
      {files.map((file) => (
        <CaseFileRow key={`${file.kind}:${file.fileId}`} file={file} io={io} />
      ))}
    </View>
  );
}
