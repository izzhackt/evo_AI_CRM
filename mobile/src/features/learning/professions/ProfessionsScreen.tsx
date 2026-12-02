// «Профессии»: вход в подбор с Эви или карточка теста интересов, «Подходят вам» (три лучших совпадения с собственным тестом),
// поиск, фильтр по интересам и группы, у карточек фото профессии. Веб: src/app/(portal)/portal/professions/page.tsx,
// ProfessionMatches, ProfessionsBrowser (правки владельца 10–11.11.2026, 17.11.2026). Отметки «созвучно вашим интересам» нет:
// веб убрал её в #1446, приложение - вместе с подсказкой под списком.
// Новый вид (вид «Живой EVO», 01.12.2026): «‹ Ещё» и крупный заголовок, белые карточки без рамки на сером, заголовки групп с числом,
// поле поиска с лупой и чипы интересов от края до края. Откуда «Подходят вам» и как считается процент - под «?» у заголовка.
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { BriefcaseBusiness } from "lucide-react-native";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { groupProfessionsByScale, searchProfessions, topProfessionMatches } from "@web/lib/portal/profession-guide";
import { ORVIS_SCALE_IDS, type OrvisScaleId, type ProfessionCardSummary } from "@web/lib/portal/professions";

import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey, useRefetchOnFocus } from "@/api/queries";
import { HubCard, HubTitle, SectionHeading, font } from "@/features/hub/parts";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { useEviEntry } from "@/features/learning/evi/hooks";
import { useOpenEvi } from "@/features/learning/evi/navigation";
import { readProfessionCards } from "@/features/learning/professions/api";
import { interestTestFromCatalog } from "@/features/learning/professions/model";
import { EviHero, TestHero } from "@/features/learning/professions/ProfessionsHero";
import { FilterChips, GroupHeading, HelpToggle, SearchField } from "@/features/learning/professions/ProfessionsParts";
import { MatchCard, ProfessionTile } from "@/features/learning/professions/ProfessionTiles";
import { useAssessmentCatalog, useOwnOrvisProfile } from "@/features/learning/tests/queries";
import { usePullRefresh } from "@/features/universities/use-pull-refresh";
import { useLang } from "@/i18n/LangProvider";
import { CardSkeleton, EmptyBlock, InlineAlert } from "@/ui/CardParts";
import { EnterItem } from "@/ui/motion";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export function ProfessionsScreen() {
  const { lang, m, t, format } = useLang();
  const { transport, userKey } = usePortalApi();
  const p = t("professions");
  useRefetchOnFocus();
  const cards = useQuery({ queryKey: ["portal", userKey, "profession-cards"], queryFn: () => readProfessionCards(transport) });
  const { refreshing, pull } = usePullRefresh(cards.refetch);
  const profile = useOwnOrvisProfile();
  // Как на вебе: сверху вход в Эви, а карточка теста - когда Эви скрыта: у студента, отозвавшего согласие на ИИ-помощников, или когда
  // на сервере нет ключа Эви. Не прочиталось ни то ни другое - Эви показана, сервер проверит сам (`useEviEntry`).
  const entry = useEviEntry();
  const openEvi = useOpenEvi();
  const testState = interestTestFromCatalog(useAssessmentCatalog().data);
  const [scale, setScale] = useState<OrvisScaleId | null>(null);
  const [query, setQuery] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const all = cards.data ?? [];
  // Как на сайте: «Подходят вам» только без фильтра по интересу и только при завершённом тесте.
  const matches = useMemo(() => (cards.data && profile && scale === null ? topProfessionMatches(cards.data, profile) : []), [cards.data, profile, scale]);
  const inScale = all.filter((card) => scale === null || card.orvisScales.includes(scale));
  const found = searchProfessions(inScale, query, lang === "ky" ? "ky" : "ru");
  const groups = scale === null ? groupProfessionsByScale(found) : found.length > 0 ? [{ scale, cards: found }] : [];
  const plural = new Intl.PluralRules(lang === "ky" ? "ky" : "ru");
  const countLabel = (count: number) => {
    const rule = plural.select(count);
    return format(p[rule === "one" ? "groupCount.one" : rule === "few" ? "groupCount.few" : "groupCount.many"], { count: String(count) });
  };
  const title = (card: ProfessionCardSummary) => (lang === "ky" ? card.titleKy : card.titleRu);
  const scaleLabels = (card: ProfessionCardSummary) => card.orvisScales.map((id) => p[`scale.${id}`]);
  const open = (card: ProfessionCardSummary) => router.navigate({ pathname: "/professions/[cardId]", params: { cardId: card.cardId } });
  // `from`: после выхода из теста вернуться на «Профессии», а не остаться в каталоге «Тестов» (ревью QA 22).
  const openTest = () => router.navigate({ pathname: "/tests/[key]", params: { key: "orvis92", from: "professions" } });
  // Результат пройденного теста открывается отсюда: в списках «Тестов» профориентации больше нет (`tests/catalog-visibility.ts`).
  const resultId = testState?.resultAttemptId ?? null;
  const result = resultId ? { label: t("tests").cardOpenResult, onOpen: () => router.navigate({ pathname: "/tests/[key]", params: { key: "orvis92", attempt: resultId, from: "professions" } }) } : null;
  return (
    <Screen topInset={false} tabBar onRefresh={() => void pull()} refreshing={refreshing}>
      <View style={{ gap: 16 }} testID="professions-screen">
        <View style={{ marginBottom: -10 }}>
          <SectionBackRow section="professions" />
        </View>
        <HubTitle testID="title-professions">{p.title}</HubTitle>
        {entry.shown ? <EviHero strings={p} onOpen={openEvi} /> : <TestHero strings={p} state={testState} onOpen={openTest} result={result} />}

        {matches.length > 0 ? (
          <View style={{ gap: 10 }} testID="profession-matches">
            <SectionHeading
              title={p.matchesHeading}
              action={<HelpToggle label={`${p.matchesSource}. ${p.matchesHelpLabel}`} open={helpOpen} onPress={() => setHelpOpen((value) => !value)} testID="matches-help-toggle" />}
            />
            {helpOpen ? (
              <View style={{ gap: 2, paddingHorizontal: 4 }} testID="matches-help">
                <Text variant="secondary" style={font.label}>
                  {p.matchesSource}
                </Text>
                <Text variant="secondary" tone="text2" style={font.sub}>
                  {p.matchesHelp}
                </Text>
              </View>
            ) : null}
            {/* Совпадения входят по очереди, как группы ниже (веб `.pt-prof-grid.pt-prof-matches`). */}
            {matches.map(({ card, percent, reasons }, index) => (
              <EnterItem key={card.cardId} index={index}>
                <MatchCard
                  cardKey={card.cardKey}
                  title={title(card)}
                  percent={percent}
                  percentLabel={format(p.matchPercent, { percent: String(percent) })}
                  reasons={format(p.matchReasons, { scales: reasons.map((id) => p[`scale.${id}`]).join(", ") })}
                  onPress={() => open(card)}
                />
              </EnterItem>
            ))}
          </View>
        ) : null}

        {/* Поиск и чипы - одна группа управления: между ними меньше воздуха, чем между блоками. */}
        <View style={{ gap: 6 }}>
          <SearchField label={p.searchLabel} value={query} onChangeText={setQuery} testID="professions-search" />
          <FilterChips<OrvisScaleId>
            label={p.filterAria}
            value={scale}
            onChange={setScale}
            options={[{ id: null, label: p.allScales }, ...ORVIS_SCALE_IDS.map((id) => ({ id, label: p[`scale.${id}`] }))]}
          />
        </View>
        {!cards.data ? (
          cards.status === "error" ? (
            <InlineAlert message={m(loadErrorKey(cards.error))} retryLabel={m("gate.retry")} onRetry={() => void cards.refetch()} testID="professions-error" />
          ) : (
            <HubCard style={{ padding: 16 }}>
              <CardSkeleton label={m("state.loading")} lines={4} />
            </HubCard>
          )
        ) : all.length === 0 || (scale !== null && inScale.length === 0) ? (
          <HubCard style={{ padding: 16 }} testID="professions-empty">
            <EmptyBlock icon={BriefcaseBusiness} title={p.emptyTitle} body={p.emptyBody} />
          </HubCard>
        ) : groups.length === 0 ? (
          <Text variant="secondary" tone="text2" accessibilityRole="summary" accessibilityLiveRegion="polite" testID="professions-search-empty" style={{ paddingHorizontal: 4 }}>
            {p.searchEmpty}
          </Text>
        ) : (
          groups.map((group) => (
            <View key={group.scale} style={{ gap: 10 }} testID={`group-${group.scale}`}>
              <GroupHeading title={p[`scale.${group.scale}`]} count={group.cards.length} label={`${p[`scale.${group.scale}`]}, ${countLabel(group.cards.length)}`} testID={`group-heading-${group.scale}`} />
              {/* Карточки профессий входят по очереди (веб `.pt-prof-grid > :nth-child(-n + 6)`). */}
              {group.cards.map((card, index) => (
                <EnterItem key={card.cardId} index={index}>
                  <ProfessionTile cardKey={card.cardKey} title={title(card)} summary={lang === "ky" ? card.summaryKy : card.summaryRu} scales={scaleLabels(card)} onPress={() => open(card)} />
                </EnterItem>
              ))}
            </View>
          ))
        )}
      </View>
    </Screen>
  );
}
