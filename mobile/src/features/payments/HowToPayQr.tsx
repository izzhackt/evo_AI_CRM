// QR «Как оплатить» (веб: HowToPayCard.tsx, #1476), новый вид (01.12.2026). QR качается один раз тем же путём, что файлы дела
// (Bearer только на портал, подписанный адрес без токена), и рисуется из локального файла кэша на белой плашке - белой и в
// тёмной теме (токены `photoPaper`/`photoInk`): банковский сканер читает тёмное на белом. «Скачать QR» отдаёт файл системному
// меню (сохранить в «Фото» / «Файлы»), «Открыть на весь экран» - QR на белой карточке поверх страницы. Пока QR качается, на его
// месте серый квадрат того же размера (экран не прыгает), сбой - причина и «Повторить».
import { Image } from "expo-image";
import { Download, Maximize2, X } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";

import { usePortalApi } from "@/api/PortalApi";
import { resolveMimeType } from "@/domain/documents-model";
import { downloadFile } from "@/features/documents/download";
import { SecondaryButton } from "@/features/hub/controls";
import { CARD_RADIUS } from "@/features/hub/parts";
import type { PaymentsIo } from "@/features/payments/io";
import { FULL_QR_CARD_PAD, fullQrSize } from "@/features/payments/qr-size";
import type { MobileStringKey } from "@/i18n";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { LinkButton, MIN_TARGET, Skeleton } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

const QR_MIME_TYPES = ["image/png", "image/jpeg"] as const;

type QrState = Readonly<{ status: "loading" }> | Readonly<{ status: "ready"; uri: string }> | Readonly<{ status: "error"; error: string }>;

export function HowToPayQr({ qrId, brand, io }: { qrId: string; brand: string | null; io: PaymentsIo }) {
  const { m, t } = useLang();
  const { tokens } = useTheme();
  const api = usePortalApi();
  const { width } = useWindowDimensions();
  const strings = t("admission");
  const [qr, setQr] = useState<QrState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState(false);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    let alive = true;
    void downloadFile(io.createDownloadDeps(api.portalBaseUrl, api.getAccessToken, api.refreshAccessToken), { kind: "case-file", fileKind: "payment_details_qr", fileId: qrId }, "payment-qr", QR_MIME_TYPES).then((result) => {
      if (alive) setQr(result.ok ? { status: "ready", uri: result.uri } : { status: "error", error: result.error });
    });
    return () => {
      alive = false;
    };
    // Адрес и токены приходят из контекста; другая версия QR - другой ключ карточки (новое монтирование), «Повторить» - attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrId, attempt]);
  const retry = useCallback(() => {
    setQr({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  const saveQr = async () => {
    if (qr.status !== "ready") return;
    setSaveError(false);
    try {
      await io.openLocalFile(qr.uri, resolveMimeType({ name: qr.uri, mimeType: null }) ?? "image/png");
    } catch {
      setSaveError(true);
    }
  };

  // Сторона QR: ширина экрана без полей страницы, карточки и белой плашки; на узком экране не меньше 220, на широком не больше 320.
  const qrSize = Math.min(320, Math.max(220, width - 32 - 32 - 16));
  const fullSize = fullQrSize(width);

  return (
    <View style={{ padding: 16, gap: 12 }}>
      {qr.status === "ready" ? (
        <>
          <View testID="how-to-pay-qr-plate" style={{ alignSelf: "center", alignItems: "center", padding: 8, gap: 6, borderRadius: CARD_RADIUS - 6, backgroundColor: tokens.photoPaper, borderWidth: 1, borderColor: tokens.line }}>
            {brand ? (
              <Text variant="caption" bold style={{ color: tokens.photoInk, textAlign: "center" }} testID="how-to-pay-qr-brand">
                {brand}
              </Text>
            ) : null}
            <Image source={{ uri: qr.uri }} accessibilityLabel={strings.howToPayQrAlt} contentFit="contain" style={{ width: qrSize, height: qrSize }} testID="how-to-pay-qr" />
          </View>
          {/* Две кнопки рядом, а когда рядом не помещаются (узкий экран, крупный шрифт) - каждая на всю ширину своей строкой. */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            <SecondaryButton label={strings.howToPayDownload} icon={Download} onPress={() => void saveQr()} testID="how-to-pay-qr-download" style={{ flexGrow: 1 }} />
            <SecondaryButton label={strings.howToPayFullscreen} icon={Maximize2} onPress={() => setFull(true)} testID="how-to-pay-qr-full" style={{ flexGrow: 1 }} />
          </View>
          {saveError ? (
            <Text variant="caption" tone="error" accessibilityRole="alert" testID="how-to-pay-qr-save-error">
              {m("docs.downloadFailed")}
            </Text>
          ) : null}
        </>
      ) : qr.status === "error" ? (
        <View style={{ gap: 4 }} testID="how-to-pay-qr-error">
          <Text variant="secondary" tone="error" accessibilityRole="alert">
            {qr.error.startsWith("docs.") ? m(qr.error as MobileStringKey) : strings.errorUnavailable}
          </Text>
          <View style={{ flexDirection: "row" }}>
            <LinkButton label={m("gate.retry")} onPress={retry} testID="how-to-pay-qr-retry" />
          </View>
        </View>
      ) : (
        <View accessible accessibilityRole="progressbar" accessibilityLabel={`${strings.howToPayQrAlt}. ${m("state.loading")}`} accessibilityState={{ busy: true }} testID="how-to-pay-qr-loading" style={{ alignSelf: "center" }}>
          <Skeleton width={qrSize + 16} height={qrSize + 16} radius={CARD_RADIUS - 6} />
        </View>
      )}
      {qr.status === "ready" ? (
        <Modal visible={full} transparent animationType="fade" onRequestClose={() => setFull(false)} statusBarTranslucent>
          <View testID="how-to-pay-qr-dialog" style={{ flex: 1, backgroundColor: tokens.dialogBackdrop, alignItems: "center", justifyContent: "center", padding: 16 }}>
            <View style={{ width: fullSize + 2 * FULL_QR_CARD_PAD, maxWidth: "100%", padding: FULL_QR_CARD_PAD, gap: 12, borderRadius: CARD_RADIUS, backgroundColor: tokens.photoPaper }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text variant="heading" accessibilityRole="header" style={{ color: tokens.photoInk, flexShrink: 1 }}>
                  {brand ?? strings.howToPayQrAlt}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel={strings.howToPayClose} onPress={() => setFull(false)} testID="how-to-pay-qr-close" style={{ width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" }}>
                  <X size={22} strokeWidth={1.8} color={tokens.photoInk} />
                </Pressable>
              </View>
              <Image source={{ uri: qr.uri }} accessibilityLabel={brand ? strings.howToPayQrAlt : undefined} contentFit="contain" style={{ width: fullSize, height: fullSize }} testID="how-to-pay-qr-large" />
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
