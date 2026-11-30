// Вкладка «Ещё» (новый вид приложения, 30.11.2026): разделы, что были в меню ☰. Карточка профиля (имя, страна и набор, как в шапке
// «Главной»), «Оплата» со следующим платежом (только у сопровождаемого: ту же сумму и срок показывает «Как оплатить») и группа
// «Выбор»: университеты (сколько в избранном) и профессии («Подбор с Эви», где Эви доступна). Выход, язык и тема - в «Профиле».
import { router } from "expo-router";
import { BriefcaseBusiness, Landmark, Wallet } from "lucide-react-native";
import { View } from "react-native";

import { selectStudentJourney } from "@web/lib/portal/student-journey";
import { isStudyCountryCode, studyCountryName } from "@web/lib/study-countries";

import { usePortalApi } from "@/api/PortalApi";
import { useCountryChoice, useFavorites, usePaymentCenter, useRefetchOnFocus } from "@/api/queries";
import { heroSub } from "@/domain/home-model";
import { howToPayAmount } from "@/domain/payments-model";
import { Chevron, HubCard, HubTitle, IconTile, ListRow, NavCard, RowLine, SectionHeading, font } from "@/features/hub/parts";
import { usePortalRefresh } from "@/features/hub/use-portal-refresh";
import { useEviEntry } from "@/features/learning/evi/hooks";
import { useLang } from "@/i18n/LangProvider";
import { useOpenSection } from "@/shell/open-section";
import { isAllowed } from "@/shell/sections";
import { useTheme } from "@/theme/ThemeProvider";
import { EnterItem } from "@/ui/motion";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

/** Первая буква имени для круга профиля (макет: одна буква). */
export function nameInitial(name: string): string {
  return (Array.from(name.trim())[0] ?? "?").toLocaleUpperCase();
}

function ProfileCard() {
  const { lang, shell, t } = useLang();
  const { tokens } = useTheme();
  const { displayName } = usePortalApi();
  const choice = useCountryChoice();
  const country = choice.data?.country ?? null;
  const studyCountry = country !== null && isStudyCountryCode(country) ? studyCountryName(country, lang) : null;
  // Набор считается так же, как в шапке «Главной»: путь страны на сегодня; без выбранной страны строки нет.
  const intake = country ? (selectStudentJourney({ country, stage: undefined, locale: lang, now: new Date() }).view?.intake.label ?? null) : null;
  const sub = heroSub({ studyCountry, intake, home: t("home") });
  return (
    <NavCard label={[shell["nav.profile"], displayName, sub].filter(Boolean).join(". ")} onPress={() => router.navigate("/profile")} testID="more-profile">
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: tokens.text, alignItems: "center", justifyContent: "center" }}>
        <Text variant="heading" style={{ ...font.cardTitle, fontSize: 22, lineHeight: 28, color: tokens.surface }}>
          {nameInitial(displayName)}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="heading" style={font.cardTitle} numberOfLines={2} testID="more-profile-name">
          {displayName}
        </Text>
        {sub ? (
          <Text variant="secondary" tone="text2" style={font.sub} testID="more-profile-sub">
            {sub}
          </Text>
        ) : null}
      </View>
      <Chevron />
    </NavCard>
  );
}

function PaymentsCard() {
  const { shell, t, format } = useLang();
  const strings = t("admission");
  const center = usePaymentCenter();
  // Следующий неоплаченный транш, как в «Как оплатить»: сумма к оплате и срок; платежей нет или не прочитались - только переход.
  const next = center.data ? howToPayAmount(center.data.dues) : null;
  const due = next?.dueOn ? format(next.overdue ? strings.howToPayAmountOverdue : strings.howToPayAmountDue, { date: next.dueOn }) : null;
  return (
    <NavCard label={[shell["nav.payments"], next?.display, due].filter(Boolean).join(". ")} onPress={() => router.navigate("/payments")} testID="more-payments">
      <IconTile icon={Wallet} />
      <Text variant="body" style={[font.rowTitle, { flex: 1 }]}>
        {shell["nav.payments"]}
      </Text>
      {next ? (
        <View style={{ alignItems: "flex-end", flexShrink: 1, maxWidth: "50%" }} testID="more-payments-next">
          <Text variant="body" style={{ ...font.rowTitle, fontVariant: ["tabular-nums"] }}>
            {next.display}
          </Text>
          {due ? (
            <Text variant="caption" tone={next.overdue ? "error" : "text2"} style={{ fontSize: 12.5, lineHeight: 16, textAlign: "right", fontVariant: ["tabular-nums"] }}>
              {due}
            </Text>
          ) : null}
        </View>
      ) : null}
      <Chevron />
    </NavCard>
  );
}

function ChoiceGroup() {
  const { shell, m, t, format } = useLang();
  const favorites = useFavorites();
  const evi = useEviEntry();
  const count = favorites.data?.total ?? 0;
  // Раздел с начала: вуз или карточка профессии, оставшиеся в стеке раздела с прошлого раза, не встают под каталог (`shell/open-section.ts`).
  const openSection = useOpenSection();
  return (
    <View style={{ gap: 10 }}>
      <SectionHeading title={shell["nav.groupChoice"]} />
      <HubCard style={{ overflow: "hidden" }}>
        <ListRow icon={Landmark} title={shell["nav.universities"]} value={count > 0 ? format(m("shell.moreFavorites"), { count: String(count) }) : null} onPress={() => openSection("universities", "/universities")} testID="more-universities" />
        <RowLine />
        <ListRow icon={BriefcaseBusiness} title={shell["nav.professions"]} value={evi.shown ? t("professions")["tab.evi"] : null} onPress={() => openSection("professions", "/professions")} testID="more-professions" />
      </HubCard>
    </View>
  );
}

export function MoreScreen() {
  const { m } = useLang();
  const { tier } = usePortalApi();
  useRefetchOnFocus();
  const { refreshing, refresh } = usePortalRefresh();
  const blocks = [<ProfileCard key="profile" />, ...(isAllowed("payments", tier) ? [<PaymentsCard key="payments" />] : []), <ChoiceGroup key="choice" />];
  return (
    <Screen topInset={false} tabBar onRefresh={refresh} refreshing={refreshing}>
      <View style={{ gap: 16 }} testID="more-screen">
        <HubTitle testID="title-more">{m("shell.tabMore")}</HubTitle>
        {blocks.map((block, index) => (
          <EnterItem key={block.key} index={index}>
            {block}
          </EnterItem>
        ))}
      </View>
    </Screen>
  );
}
