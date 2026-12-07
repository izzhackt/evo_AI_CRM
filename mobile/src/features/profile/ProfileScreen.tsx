// Профиль (веб: portal/profile/page.tsx). Новый вид (30.11.2026, вариант C по выбору Айвара): «‹ Ещё», заголовок, имя со страной и
// этапом и переключатель «Данные | Настройки» - каждая часть на один экран.
// «Данные»: мои данные (имя, почта, логин только для чтения, меняет куратор), «Ваша анкета», результаты тестов, консультация.
// «Настройки»: язык и тема (окно выбора), «Страна поступления» (единственное место смены страны - владелец, 07.12.2026: на «Главной»
// строки смены нет; строка раскрывает тот же выбор страны, что первый выбор на «Главной»), смена пароля, поддержка,
// «Конфиденциальность» (отдельный экран: политика, согласие на ИИ, удаление аккаунта - замечание владельца 01.12.2026: не на основной
// странице), «Выйти», версия и лицензии.
// Телефон не меняется: на вебе такой строки нет (меняет куратор), поэтому и здесь только чтение имени и почты.
import { useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { KeyRound, Languages, LifeBuoy, ListChecks, LogOut, MapPin, ShieldCheck, SunMoon } from "lucide-react-native";
import { useCallback, useState } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import { timelineCountryOptions } from "@web/lib/portal/student-journey";
import { isStudyCountryCode, studyCountryName } from "@web/lib/study-countries";

import { usePortalApi } from "@/api/PortalApi";
import { useCountryChoice, useOverview } from "@/api/queries";
import { stageLabel } from "@/domain/presentation";
import { ConsultationCard } from "@/features/consultation/ConsultationCard";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { HubCard, HubTitle, ListRow, RowLine } from "@/features/hub/parts";
import { CountryPicker } from "@/features/portal/CountryChoiceCard";
import { go, WRITE_EVO_ROUTE } from "@/features/portal/navigation";
import { ChoiceSheet } from "@/features/profile/ChoiceSheet";
import { openExternal, SUPPORT_URL } from "@/features/profile/external";
import { LicensesScreen } from "@/features/profile/LicensesScreen";
import { PasswordCard } from "@/features/profile/PasswordCard";
import { PrivacyScreen } from "@/features/profile/PrivacyScreen";
import { useOwnApplication, useOwnLogin, useOwnProfile, useSaveLanguage } from "@/features/profile/use-profile";
import { applicationAnswers } from "@/features/registration/answers";
import { useLang } from "@/i18n/LangProvider";
import type { Lang } from "@/i18n";
import { useSession } from "@/session/SessionProvider";
import { useTheme, type ThemeChoice } from "@/theme/ThemeProvider";
import { CardHead, CardSkeleton, InlineAlert, LinkButton } from "@/ui/CardParts";
import { Card, Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

type Part = "data" | "settings";

/** Строка данных: подпись слева, значение справа (длинная почта переносится, а не обрезается). */
function FieldRow({ label, value, testID, divider }: { label: string; value: string; testID: string; divider: boolean }) {
  const { tokens } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      testID={testID}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: divider ? 1 : 0, borderTopColor: tokens.line }}
    >
      {/* Подпись своей ширины («Логин для входа» в одну строку), значение забирает остаток и переносится, если длинное. */}
      <Text variant="secondary" tone="text2" style={{ flexShrink: 0, maxWidth: "45%" }}>
        {label}
      </Text>
      <Text variant="body" selectable style={{ flex: 1, textAlign: "right" }}>
        {value}
      </Text>
    </View>
  );
}

/**
 * Имя со страной и этапом под ним (метки читаются отдельно от профиля: сбой чтения - без метки, как на вебе). Круга с буквой
 * имени нет (решение владельца 07.12.2026, как в «Профиле» на вебе): имя - главное в шапке.
 */
function Identity({ name, chips }: { name: string; chips: readonly string[] }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }} testID="profile-hero">
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text variant="heading" bold numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6} testID="profile-hero-name" style={{ fontSize: 18, lineHeight: 23 }}>
          {name}
        </Text>
        {chips.length > 0 ? (
          <Text variant="secondary" tone="text2" testID="profile-chips">
            {chips.join(" · ")}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function ProfileScreen() {
  const { lang, setLang, profile: web, m, format, t } = useLang();
  const { choice, setChoice } = useTheme();
  const { state, signOut } = useSession();
  const { userKey, tier } = usePortalApi();
  const client = useQueryClient();
  const profile = useOwnProfile();
  const login = useOwnLogin();
  const application = useOwnApplication();
  const countryChoice = useCountryChoice();
  const overview = useOverview();
  const saveLanguage = useSaveLanguage();
  const [part, setPart] = useState<Part>("data");
  const [sheet, setSheet] = useState<"lang" | "theme" | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [countryOpen, setCountryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [licensesOpen, setLicensesOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [linkFailed, setLinkFailed] = useState(false);
  const name = profile.data?.displayName ?? (state.kind === "active" ? state.session.authority.displayName : "");
  const version = Constants.expoConfig?.version ?? "";
  const admission = t("admission");
  const timeline = t("timeline");
  const apply = t("apply") as unknown as Readonly<Record<string, string>>;
  // Метки как на вебе: страна поступления (если выбрана) и этап дела (только у клиента на сопровождении).
  const country = countryChoice.data?.country ?? null;
  // Название для строки «Страна поступления»: шесть стран и «Пока не решил» (у него в метках шапки названия нет).
  const countryOptions = timelineCountryOptions(lang);
  const countryLabel = country === null ? null : (countryOptions.find((option) => option.code === country)?.label ?? null);
  const countrySource = countryChoice.data?.source ?? null;
  const sourceNote = countrySource === "application" ? timeline.sourceApplication : countrySource === "case" ? timeline.sourceCase : null;
  const stage = tier === "assisted" && overview.data ? stageLabel(overview.data.operationalStage, admission) : null;
  const chips = [country !== null && isStudyCountryCode(country) ? studyCountryName(country, lang) : null, stage ? `${admission.stageTerm}: ${stage}` : null].filter(
    (chip): chip is string => chip !== null,
  );
  const langOptions = [
    { value: "ru" as const, label: web.languageRu },
    { value: "ky" as const, label: web.languageKy },
  ];
  const themeOptions = [
    { value: "light" as const, label: m("profile.themeLight") },
    { value: "dark" as const, label: m("profile.themeDark") },
    { value: "system" as const, label: m("profile.themeSystem") },
  ];

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await client.refetchQueries({ queryKey: ["portal", userKey], type: "active" });
    } finally {
      setRefreshing(false);
    }
  }, [client, userKey]);

  const chooseLanguage = (next: Lang) => {
    if (next === lang || saveLanguage.isPending) return;
    // Как на вебе: язык меняется после ответа сервера, сбой оставляет прежний и говорит об этом.
    saveLanguage.mutate(next, { onSuccess: () => setLang(next) });
  };

  const open = async (url: string) => {
    setLinkFailed(false);
    if (!(await openExternal(url))) setLinkFailed(true);
  };

  const data = (
    <>
      <HubCard style={{ overflow: "hidden" }}>
        {profile.isError && !profile.data ? (
          <View style={{ padding: 16 }}>
            <InlineAlert message={m("error.load")} retryLabel={m("profile.retry")} onRetry={() => void profile.refetch()} testID="profile-error" />
          </View>
        ) : null}
        {name ? <FieldRow label={m("profile.nameLabel")} value={name} testID="profile-name" divider={false} /> : null}
        {profile.data ? <FieldRow label={m("profile.emailLabel")} value={profile.data.email} testID="profile-email" divider={Boolean(name)} /> : null}
        {login.data ? <FieldRow label={web.loginLabel} value={login.data} testID="profile-login-row" divider /> : null}
      </HubCard>
      {/* #1360: телефон и имя в кабинете не правятся (RPC для этого нет), меняет куратор: у клиента на сопровождении под карточкой
          строка и ссылка «Написать EVO» в чат. У самостоятельного студента строки «Телефон и имя меняет менеджер: запишитесь на
          консультацию ниже, и он исправит.» нет (решение владельца 02.12.2026), и места под неё тоже: пустой блок с отрицательным
          отступом сдвинул бы карточки ниже. Строка `dataNoteApproved` остаётся в словаре веба, где её показывают. */}
      {tier === "assisted" ? (
        <View style={{ gap: 4, marginTop: -6, paddingHorizontal: 4 }}>
          <Text variant="secondary" tone="text2" testID="profile-data-note">
            {web.dataNote}
          </Text>
          <LinkButton label={web.dataWrite} onPress={() => go(WRITE_EVO_ROUTE)} testID="profile-write-evo" />
        </View>
      ) : null}

      {application.isPending ? (
        <Card>
          <CardSkeleton label={`${apply.answersHeading}. ${m("state.loading")}`} lines={3} testID="profile-application-loading" />
        </Card>
      ) : application.isError ? (
        <Card>
          <CardHead title={apply.answersHeading} />
          <InlineAlert message={web.applicationUnavailable} retryLabel={m("profile.retry")} onRetry={() => void application.refetch()} testID="profile-application-error" />
        </Card>
      ) : application.data ? (
        <Card>
          <CardHead title={apply.answersHeading} />
          <View style={{ gap: 12 }} testID="profile-application">
            {applicationAnswers(application.data.questionnaire, apply, lang).map((row) => (
              <View key={row.label} accessible accessibilityLabel={`${row.label}: ${row.value}`} style={{ gap: 2 }}>
                <Text variant="caption" tone="text2">
                  {row.label}
                </Text>
                <Text variant="body" selectable>
                  {row.value}
                </Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      <HubCard style={{ overflow: "hidden" }}>
        <ListRow icon={ListChecks} title={web.testsLink} onPress={() => go("/tests")} testID="profile-tests-link" />
      </HubCard>

      <ConsultationCard />
    </>
  );

  const settings = (
    <>
      <HubCard style={{ overflow: "hidden" }}>
        <ListRow icon={Languages} title={web.languageHeading} value={lang === "ky" ? web.languageKy : web.languageRu} onPress={() => setSheet("lang")} testID="profile-lang-row" />
        <RowLine />
        <ListRow icon={SunMoon} title={m("profile.theme")} value={themeOptions.find((o) => o.value === choice)?.label ?? null} onPress={() => setSheet("theme")} testID="profile-theme-row" />
        <RowLine />
        <ListRow
          icon={MapPin}
          title={timeline.choiceGroup}
          value={countryLabel}
          label={countryLabel ? `${timeline.choiceGroup}: ${countryLabel}` : timeline.choiceGroup}
          expanded={countryOpen}
          onPress={() => setCountryOpen(!countryOpen)}
          testID="profile-country-row"
        />
        <RowLine />
        <ListRow icon={KeyRound} title={m("profile.passwordOpen")} onPress={() => setPasswordOpen(true)} testID="password-open" />
      </HubCard>
      {saveLanguage.isError ? <InlineAlert message={web.languageError} testID="profile-lang-error" /> : null}
      {countryOpen ? (
        <Card>
          <CountryPicker
            current={country}
            source={countrySource}
            lead={sourceNote ? `${sourceNote} ${timeline.changeLead}` : timeline.changeLead}
            onDone={(code) => {
              setCountryOpen(false);
              // Как веб (фокус возвращается на кнопку): читалка называет новую страну, строка уже закрыта.
              const next = countryOptions.find((option) => option.code === code)?.label;
              if (next) AccessibilityInfo.announceForAccessibility(`${timeline.choiceGroup}: ${next}`);
            }}
            onCancel={() => setCountryOpen(false)}
          />
        </Card>
      ) : null}
      {passwordOpen ? <PasswordCard startOpen onClose={() => setPasswordOpen(false)} /> : null}

      <HubCard style={{ overflow: "hidden" }}>
        <ListRow icon={LifeBuoy} title={web.supportLink} onPress={() => void open(SUPPORT_URL)} testID="profile-support" />
        <RowLine />
        <ListRow icon={ShieldCheck} title={web.privacyHeading} onPress={() => setPrivacyOpen(true)} testID="profile-privacy-row" />
      </HubCard>
      {linkFailed ? <InlineAlert message={m("profile.openFailed")} /> : null}

      <HubCard style={{ overflow: "hidden" }}>
        <ListRow
          icon={LogOut}
          title={busy ? m("profile.signingOut") : web.logout}
          chevron={false}
          onPress={() => {
            if (busy) return;
            setBusy(true);
            void signOut().finally(() => setBusy(false));
          }}
          testID="sign-out"
        />
      </HubCard>

      <View style={{ alignItems: "center", gap: 2 }}>
        {version ? (
          <Text variant="caption" tone="text2" testID="profile-version">
            {format(m("profile.version"), { version })}
          </Text>
        ) : null}
        <Pressable accessibilityRole="link" onPress={() => setLicensesOpen(true)} hitSlop={8} testID="profile-licenses" style={{ minHeight: 44, justifyContent: "center" }}>
          <Text variant="caption" tone="text2" style={{ textDecorationLine: "underline" }}>
            {m("profile.licenses")}
          </Text>
        </Pressable>
      </View>
    </>
  );

  return (
    <Screen topInset={false} tabBar onRefresh={() => void refresh()} refreshing={refreshing}>
      <View style={{ gap: 16 }} testID="profile-screen">
        <View style={{ marginBottom: -10 }}>
          <SectionBackRow section="profile" />
        </View>
        <HubTitle>{web.title}</HubTitle>
        <Identity name={name} chips={chips} />
        <Segmented<Part>
          value={part}
          onChange={setPart}
          semantics="tabs"
          testIDPrefix="profile-part"
          options={[
            { value: "data", label: m("profile.partData") },
            { value: "settings", label: m("profile.partSettings") },
          ]}
        />
        {part === "data" ? data : settings}
      </View>
      <ChoiceSheet visible={sheet === "lang"} title={web.languageHeading} value={lang} options={langOptions} onChoose={chooseLanguage} onClose={() => setSheet(null)} testIDPrefix="profile-lang" />
      <ChoiceSheet<ThemeChoice> visible={sheet === "theme"} title={m("profile.theme")} value={choice} options={themeOptions} onChoose={setChoice} onClose={() => setSheet(null)} testIDPrefix="theme" />
      <LicensesScreen visible={licensesOpen} onClose={() => setLicensesOpen(false)} />
      <PrivacyScreen visible={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </Screen>
  );
}
