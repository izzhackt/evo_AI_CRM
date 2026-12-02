// «Университеты»: шесть карточек стран и поиск по городу и названию вуза по всем странам (веб S3, 7.3).
// Новый вид (30.11.2026): «‹ Учёба» (с 02.12.2026 раздел в «Учёбе», а не в «Ещё») и крупный заголовок, как у корня других разделов,
// строка «Избранное» в белой карточке (вела и ведёт на «Главную» к списку избранных вузов), поиск и «Страны» карточками. Вводной
// строки под заголовком нет (01.12.2026).
import { useLocalSearchParams } from "expo-router";
import { Heart } from "lucide-react-native";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { universitiesEntryCountry } from "@web/lib/portal/university-index";

import { useCountryChoice } from "@/api/queries";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { HubCard, HubTitle, ListRow, SectionHeading } from "@/features/hub/parts";
import { goStamped } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { useSectionBack } from "@/shell/useSectionBack";
import { CardSkeleton } from "@/ui/CardParts";
import { EnterItem } from "@/ui/motion";
import { Screen } from "@/ui/Screen";
import { TextField } from "@/ui/TextField";

import { CatalogFrame } from "./CatalogFrame";
import { useEntryRedirect } from "./useEntryRedirect";
import { CountryCardView } from "./cards";
import { useFavoriteState } from "./FavoritesContext";
import { ResultsStatus, tileItem } from "./lists";
import { CARD_GAP } from "./look";
import { countryCards, searchIndex, tileModel } from "./model";
import { NearList } from "./NearList";

/** Длина запроса поиска (веб: `maxLength={100}`). */
const SEARCH_MAX = 100;
/** Куда ведёт строка «Избранное»: «Главная», вкладка «Вузы» (метку `at` добавляет `goStamped`: повторная ссылка срабатывает снова). */
const FAVORITES_ROUTE = "/home?list=universities";

export function UniversitiesScreen() {
  const { t, m, lang } = useLang();
  const strings = t("universities");
  const [query, setQuery] = useState("");
  const favorites = useFavoriteState();
  const now = useMemo(() => new Date(), []);
  // Строка «‹ Учёба» есть только у входа в раздел; глубже в стеке (открыт из «Все страны») её нет, и прижимать заголовок не к чему.
  const back = useSectionBack("universities");
  // Каталог открывается на стране студента; «Все страны» (`?all=1`) и отсутствие страны дают этот экран.
  const params = useLocalSearchParams<{ all?: string; from?: string }>();
  const all = params.all === "1";
  const choice = useCountryChoice();
  const ownCountry = universitiesEntryCountry({ query: "", all }, choice.data ?? null);
  useEntryRedirect(ownCountry, params.from);
  // Сбой чтения выбора не ждёт повторов запроса: сразу общий список.
  if (!all && ((choice.isLoading && !choice.isError && choice.failureCount === 0) || ownCountry !== null)) {
    return (
      <Screen topInset={false} tabBar>
        <HubCard style={{ padding: 16 }}>
          <CardSkeleton label={`${strings.title}. ${m("state.loading")}`} lines={3} testID="catalog-entry" />
        </HubCard>
      </Screen>
    );
  }
  return (
    <CatalogFrame
      header={
        <>
          {back ? (
            <View style={{ marginBottom: -10 }}>
              <SectionBackRow section="universities" />
            </View>
          ) : null}
          <HubTitle testID="title-universities">{strings.title}</HubTitle>
          {/* «Избранное» (веб: кнопка с сердцем у поиска) ведёт на «Главную» к списку «Вузы» с избранным. */}
          <HubCard style={{ overflow: "hidden" }}>
            <ListRow icon={Heart} title={strings.favoritesLink} onPress={() => goStamped(FAVORITES_ROUTE)} testID="catalog-favorites-link" />
          </HubCard>
        </>
      }
    >
      {(index) => {
        const trimmed = query.trim();
        const found = trimmed === "" ? null : searchIndex(index, trimmed);
        return (
          <View style={{ gap: 16 }}>
            <TextField
              label={strings.searchLabel}
              value={query}
              onChangeText={setQuery}
              placeholder={strings.searchPlaceholder}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              maxLength={SEARCH_MAX}
              testID="university-search"
              clearLabel={strings.searchClear}
              onClear={() => setQuery("")}
            />
            {found === null ? (
              <View style={{ gap: 10 }}>
                <SectionHeading title={strings.countriesHeading} />
                <View style={{ gap: CARD_GAP }}>
                  {/* Карточки стран входят по очереди (веб `.pt-place-grid > :nth-child(-n + 6)`). */}
                  {countryCards(index, strings, lang).map((card, position) => (
                    <EnterItem key={card.code} index={position}>
                      <CountryCardView card={card} strings={strings} />
                    </EnterItem>
                  ))}
                </View>
              </View>
            ) : (
              <>
                <ResultsStatus found={found.length} trimmed={trimmed} strings={strings} onClear={() => setQuery("")} />
                {found.length > 0 ? (
                  <NearList
                    gap={CARD_GAP}
                    listKey={`search:${trimmed}`}
                    items={found.map((item, position) => tileItem({ id: item.id, tile: tileModel(index, item, { strings, lang, now, showPlace: true }), strings, favorites, position }))}
                  />
                ) : null}
              </>
            )}
          </View>
        );
      }}
    </CatalogFrame>
  );
}
