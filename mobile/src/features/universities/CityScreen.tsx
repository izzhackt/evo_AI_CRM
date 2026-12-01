// Город: шапка с фото, «Интересный факт» со ссылкой «Источник», карточки вузов города.
// Город без фото страницы не имеет (веб: 404). Новый вид (30.11.2026): шапка `PlaceHeader` (название 30), факт белой карточкой,
// заголовок «Университеты» 19 жирным над карточками вузов. Абзаца-описания нет (01.12.2026), `page.summary` в модели остаётся.
import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useMemo } from "react";

import { countryCodeFromSlug, localizedText } from "@web/lib/portal/university-index";

import { HubCard, SectionHeading, font } from "@/features/hub/parts";
import { useLang } from "@/i18n/LangProvider";
import { Text } from "@/ui/Text";

import { CatalogFrame } from "./CatalogFrame";
import { ExternalLink } from "./ExternalLink";
import { useFavoriteState } from "./FavoritesContext";
import { tileItem } from "./lists";
import { CARD_GAP } from "./look";
import { cityPageModel, tileModel } from "./model";
import { NearList } from "./NearList";
import { NotFoundBlock } from "./NotFoundBlock";
import { countryRoute, CreditedPhoto, geographyUrls, PathRow, usePhotoPixels } from "./parts";
import { PlaceHeader } from "./PlaceHeader";
import { geographyPhotoCredit } from "./photos";

export function CityScreen() {
  const params = useLocalSearchParams<{ code: string; city: string }>();
  const code = countryCodeFromSlug(String(params.code ?? ""));
  const cityKey = String(params.city ?? "");
  const { t, lang } = useLang();
  const strings = t("universities");
  const favorites = useFavoriteState();
  const pixels = usePhotoPixels();
  const now = useMemo(() => new Date(), []);
  if (code === null) return <NotFoundBlock />;
  return (
    <CatalogFrame>
      {(index) => {
        const page = cityPageModel(index, code, cityKey, strings, lang);
        const country = index.countries.find((entry) => entry.code === code);
        if (page === null || !country) return <NotFoundBlock embedded />;
        return (
          <View style={{ gap: 16 }}>
            <PathRow
              crumbs={[
                { label: localizedText(country.name, lang), href: countryRoute(code) },
                { label: page.name, href: null },
              ]}
              strings={strings}
            />
            <PlaceHeader
              // Фото места - фон: его смысл несёт текст рядом, поэтому читалке оно не нужно (веб: `alt=""`). «©» в верхнем углу, как в вебе.
              photo={<CreditedPhoto urls={geographyUrls(page.city.photo, pixels)} height={180} label={page.name} strings={strings} credit={geographyPhotoCredit(page.city.photo)} placement="top" decorative />}
              title={page.name}
              counts={page.counts}
            />
            <HubCard style={{ padding: 16, gap: 4 }} testID="city-fact">
              <Text variant="caption" tone="text2" style={font.label}>
                {strings.cityFactLabel}
              </Text>
              <Text variant="secondary">{page.fact}</Text>
              <ExternalLink url={page.city.fact.sourceUrl} label={strings.factSource} testID="city-fact-source" />
            </HubCard>
            <View style={{ gap: 10 }}>
              {/* Число вузов уже стоит под названием города: у заголовка его нет. */}
              <SectionHeading title={strings.cityUniversitiesHeading} />
              <NearList
                gap={CARD_GAP}
                listKey={`city:${cityKey}`}
                items={page.universities.map((item, position) =>
                  tileItem({ id: item.id, tile: tileModel(index, item, { strings, lang, now, showPlace: false }), strings, favorites, position }),
                )}
              />
            </View>
          </View>
        );
      }}
    </CatalogFrame>
  );
}
