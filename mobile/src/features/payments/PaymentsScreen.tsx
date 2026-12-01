// Оплата: реквизиты «Как оплатить» (текст и QR), затем «Платежи» - по услугам, со сводкой сумм, полосой и строками, чек на
// самой строке. Источник - одно чтение student_portal_payment_center_v1 (миграция 358); образец - PaymentsView.tsx (веб, #1452),
// правила строк - общий payment-rows.ts. Деньги в приложении не двигаются: оплата идёт вне приложения, студент прикладывает
// чек, засчитывает куратор. Платёж вне графика - «Добавить платёж»: единственный ввод суммы, валюты и дня.
// Новый вид (01.12.2026, как «Профиль»): «‹ Ещё» и крупный заголовок, белые карточки без рамки на сером фоне - «Как оплатить»,
// по карточке на услугу, «Добавленные платежи» (без строки-пояснения) и внизу строка «Написать куратору».
import { MessageCircle, Wallet } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { PaymentProofResult } from "@web/lib/portal/payment-proof";

import { usePortalApi } from "@/api/PortalApi";
import { usePaymentCenter, useRefetchOnFocus } from "@/api/queries";
import { buildPaymentsPage, howToPayAmount } from "@/domain/payments-model";
import { HubCard, HubTitle, ListRow, SectionHeading } from "@/features/hub/parts";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { AddPaymentForm } from "@/features/payments/AddPaymentForm";
import { HowToPayCard } from "@/features/payments/HowToPayCard";
import { nativePaymentsIo, type PaymentsIo } from "@/features/payments/io";
import { PaySectionHead } from "@/features/payments/parts";
import { PaymentTable, type AttachedProofs } from "@/features/payments/PaymentRow";
import { ServiceBlock } from "@/features/payments/ServiceBlock";
import { SlotButton } from "@/features/payments/SlotButton";
import { go } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { CardSkeleton, EmptyBlock, InlineAlert } from "@/ui/CardParts";
import { Screen } from "@/ui/Screen";

export function PaymentsScreen({ io = nativePaymentsIo }: { io?: PaymentsIo }) {
  const { m, t } = useLang();
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  useRefetchOnFocus();
  const strings = t("admission");
  const center = usePaymentCenter();
  const [refreshing, setRefreshing] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // Идёт отправка из «Добавить платёж»: закрыть форму посреди отправки нельзя (студент не увидел бы ни успеха, ни отказа).
  const [addBusy, setAddBusy] = useState(false);
  const [attached, setAttached] = useState<AttachedProofs>(() => new Map());
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await client.refetchQueries({ queryKey: ["portal", userKey], type: "active" });
    } finally {
      setRefreshing(false);
    }
  }, [client, userKey]);
  const markAttached = useCallback((lineKey: string, result: PaymentProofResult | null) => {
    setAttached((current) => new Map(current).set(lineKey, result));
  }, []);

  const data = center.data;
  const page = useMemo(() => (data ? buildPaymentsPage(data, strings) : null), [data, strings]);
  const add = data?.canUpload ? <SlotButton look="add" label={strings.receiptAddPayment} expanded={addOpen} disabled={addBusy} onPress={() => setAddOpen((open) => !open)} testID="payments-add" /> : null;

  return (
    <Screen topInset={false} tabBar onRefresh={() => void refresh()} refreshing={refreshing}>
      <View style={{ gap: 16 }} testID="payments-screen">
        <View style={{ marginBottom: -10 }}>
          <SectionBackRow section="payments" />
        </View>
        <HubTitle testID="title-payments">{strings.paymentsTitle}</HubTitle>

        {data === undefined || page === null ? (
          center.status === "error" ? (
            <InlineAlert message={strings.paymentsLoadError} retryLabel={m("gate.retry")} onRetry={() => void center.refetch()} testID="payments-error" />
          ) : (
            <HubCard style={{ padding: 16 }}>
              <CardSkeleton label={`${strings.paymentsHeading}. ${m("state.loading")}`} lines={3} />
            </HubCard>
          )
        ) : (
          <>
            {data.details ? <HowToPayCard key={data.details.qrId ?? "text"} details={data.details} amount={howToPayAmount(data.dues)} io={io} /> : null}

            <View style={{ gap: 10 }}>
              <PaySectionHead title={strings.paymentsHeading} action={add} />
              {addOpen && data.canUpload ? <AddPaymentForm io={io} currencies={page.currencies} defaultCurrency={page.defaultCurrency} onClose={() => setAddOpen(false)} onBusyChange={setAddBusy} /> : null}
              {page.empty ? (
                <HubCard style={{ padding: 16 }}>
                  <EmptyBlock icon={Wallet} title={strings.paymentsEmptyTitle} body={strings.paymentsEmptyBody} />
                </HubCard>
              ) : (
                <View testID="payments-list" style={{ gap: 12 }}>
                  {page.services.map((service, index) => (
                    <ServiceBlock key={service.key} view={service} index={index} io={io} attached={attached} onAttached={markAttached} />
                  ))}
                  {/* Чеки без платежа в графике: своя группа под услугами, куратор отнесёт их сам. */}
                  {page.added.length > 0 ? (
                    <View testID="payments-added" style={{ gap: 10, marginTop: page.services.length === 0 ? 0 : 4 }}>
                      <SectionHeading title={strings.receiptAddedHeading} />
                      <HubCard style={{ overflow: "hidden" }}>
                        <PaymentTable lines={page.added} dividedFirst={false} io={io} attached={attached} onAttached={markAttached} testIDPrefix="added" />
                      </HubCard>
                    </View>
                  ) : null}
                </View>
              )}
            </View>

            {/* Чат с куратором - строкой-переходом внизу страницы; при пустом списке её подсказывает карточка выше. */}
            <HubCard style={{ overflow: "hidden" }}>
              <ListRow icon={MessageCircle} title={strings.paymentsWriteCurator} onPress={() => go("/messages/chat")} testID="payments-write-evo" />
            </HubCard>
          </>
        )}
      </View>
    </Screen>
  );
}
