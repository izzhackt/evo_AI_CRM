// Строка «Платежей» (веб: PaymentRow в PaymentsView.tsx, #1452), новый вид (01.12.2026): чистая строка карточки услуги вместо
// таблицы «подпись - значение». Сверху дата и сумма, под датой имя транша, ниже чип состояния (и «просрочено»), причина отказа и
// действие с чеком: файл плашкой, «Приложить чек» или «Заменить» (ReceiptSlot), у принятой оплаты без файла - ProofSlot, после
// него «Чек приложен» (G34). Подписей колонок на экране нет: дату, сумму и статус видно по виду, а читалка слышит их словами
// («Дата …. Сумма …. Статус: …») одной фразой. Нет ни файла, ни действия - нет и строки чека (тире таблицы больше нет).
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import type { PaymentProofResult } from "@web/lib/portal/payment-proof";

import type { PaymentLineView, ReceiptFile } from "@/domain/payments-model";
import { font } from "@/features/hub/parts";
import type { PaymentsIo } from "@/features/payments/io";
import { PayStatusChip } from "@/features/payments/parts";
import { ProofSlot } from "@/features/payments/ProofSlot";
import { ReceiptFileLink } from "@/features/payments/ReceiptFileLink";
import { ReceiptSlot } from "@/features/payments/ReceiptSlot";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { announce } from "@/ui/a11y";
import { Money } from "@/ui/Money";
import { Text } from "@/ui/Text";

/**
 * Файлы, приложенные к принятой оплате за время, пока страница открыта: ключ строки -> ответ сервера (`null`: ответ не той формы).
 * Строка держит «Чек приложен» и ссылку и после перечитывания, когда данные уже дали записи файл и ProofSlot исчез.
 */
export type AttachedProofs = ReadonlyMap<string, PaymentProofResult | null>;

type RowProps = {
  view: PaymentLineView;
  io: PaymentsIo;
  attached: AttachedProofs;
  onAttached: (lineKey: string, result: PaymentProofResult | null) => void;
  testID: string;
};

/** «Чек приложен» после загрузки файла к принятой оплате. Читалка слышит сообщение сразу, при появлении. */
function ProofAttachedNote({ testID }: { testID: string }) {
  const { t } = useLang();
  const strings = t("admission");
  useEffect(() => {
    announce(strings.proofAttached);
  }, [strings.proofAttached]);
  return (
    <Text variant="secondary" tone="ok" bold accessibilityRole="alert" accessibilityLiveRegion="polite" testID={testID}>
      {strings.proofAttached}
    </Text>
  );
}

/** Чек строки: файл, кнопка чека, чек к принятой оплате, «Чек приложен». Ничего из этого нет - ничего и не рисуется. */
function ReceiptCell({ view, io, attached, onAttached, testID }: RowProps) {
  const proof = attached.get(view.line.key);
  const justAttached = proof !== undefined;
  // Ссылка из данных строки; пока данные не перечитаны, а файл уже сохранён, ссылка из ответа сервера.
  const file: ReceiptFile | null = view.file ?? (proof ? { fileKind: "receipt", fileId: proof.fileId, filename: proof.filename } : null);
  const showProof = !justAttached && view.proofEventId !== null;
  if (file === null && view.slot === null && !showProof && !justAttached) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }} testID={`${testID}-receipt`}>
      {file ? <ReceiptFileLink io={io} file={file} testID={`${testID}-open`} /> : null}
      {view.slot ? <ReceiptSlot io={io} view={view} mode={view.slot} testID={`${testID}-slot`} /> : null}
      {showProof && view.proofEventId ? (
        <ProofSlot io={io} paymentEventId={view.proofEventId} lineKey={view.line.key} context={view.context} testID={`${testID}-proof`} onAttached={onAttached} />
      ) : null}
      {justAttached ? <ProofAttachedNote testID={`${testID}-proof-sent`} /> : null}
    </View>
  );
}

export function PaymentRow({ divided, ...props }: RowProps & { /** Линия над строкой: между строками и под сводкой услуги. */ divided: boolean }) {
  const { view, testID } = props;
  const { t } = useLang();
  const { tokens } = useTheme();
  const strings = t("admission");
  const status = [view.status.label, view.overdueLabel].filter(Boolean).join(", ");
  // Одна фраза для читалки - со словами колонок сайта: «Дата 03.11.2026. Сумма 40 $. Статус: На проверке». Кнопки чека - отдельно.
  const spoken = [view.dateText === "—" ? null : `${strings.receiptColumnDate} ${view.dateText}`, view.rowLabel, `${strings.receiptColumnAmount} ${view.money}`, `${strings.receiptColumnStatus}: ${status}`, view.rejectReason]
    .filter(Boolean)
    .join(". ");
  return (
    <View testID={testID} style={{ gap: 10, paddingVertical: 12, paddingRight: 16, borderTopWidth: divided ? StyleSheet.hairlineWidth : 0, borderTopColor: tokens.line }}>
      <View accessible accessibilityLabel={spoken} testID={`${testID}-info`} style={{ gap: 8 }}>
        <View style={{ gap: 2 }}>
          {/* Дата слева, сумма справа; не помещаются рядом (320 pt, крупный шрифт) - сумма строкой ниже, число не рвётся. Имя транша -
              своей строкой под ними: длинное имя переносится, а сумму с места не сдвигает. */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12, rowGap: 2 }}>
            <Text variant="body" style={[font.rowTitle, { flexShrink: 1, fontVariant: ["tabular-nums"] }]} testID={`${testID}-date`}>
              {view.dateText}
            </Text>
            <Money weight="semibold" size={16} testID={`${testID}-amount`}>
              {view.money}
            </Money>
          </View>
          {view.rowLabel ? (
            <Text variant="secondary" tone="text2" style={font.sub} testID={`${testID}-label`}>
              {view.rowLabel}
            </Text>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <PayStatusChip label={view.status.label} tone={view.status.tone} testID={`${testID}-status`} />
          {view.overdueLabel ? <PayStatusChip label={view.overdueLabel} tone="danger" testID={`${testID}-overdue`} /> : null}
        </View>
        {view.rejectReason ? (
          <Text variant="secondary" tone="error" style={font.sub} testID={`${testID}-reason`}>
            {view.rejectReason}
          </Text>
        ) : null}
      </View>
      <ReceiptCell {...props} />
    </View>
  );
}

/**
 * Строки одной услуги или «Добавленных платежей» по порядку дат (порядок задаёт общий модуль). Линии между строками начинаются
 * под текстом (отступ 16 слева), а у первой строки линия - только под сводкой услуги (`dividedFirst`).
 */
export function PaymentTable({ lines, dividedFirst, testIDPrefix, ...rest }: Omit<RowProps, "view" | "testID"> & { lines: readonly PaymentLineView[]; dividedFirst: boolean; testIDPrefix: string }) {
  return (
    <View style={{ paddingLeft: 16 }}>
      {lines.map((view, index) => (
        <PaymentRow key={view.line.key} view={view} divided={index > 0 || dividedFirst} testID={`${testIDPrefix}-entry-${index}`} {...rest} />
      ))}
    </View>
  );
}
