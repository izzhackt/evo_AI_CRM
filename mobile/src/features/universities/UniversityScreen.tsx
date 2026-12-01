// Страница вуза: путь, фото с подписью, сердечко, обзор, сайт, «Стоимость» (если есть опубликованные
// строки), «Программы вуза» (подбор, окно программы, кнопка «Добавить в мои программы» - ProgramSection.tsx).
// Программы по #1357: описание программ вуза живёт здесь (каталог), а выбранные студентом программы -
// ОДНО место, «Мои программы» (вкладка «Мой список» на Главной); это название везде одно.
// Веб: src/app/(portal)/portal/universities/[id]/page.tsx, components/portal/universities/Detail.tsx.
// Новый вид (30.11.2026): крупное название с сердечком, обзор и сайт белой карточкой, «Стоимость» и «Программы вуза» - заголовками
// 19 жирным над белыми карточками, суммы моноширинным (`ui/Money`), строки стоимости через волосяную линию.
import { useLocalSearchParams } from "expo-router";
import { MessageCircle } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { useMemo } from "react";

import { universityUuid } from "@web/lib/platform-university-catalog";
import { localizedText } from "@web/lib/portal/university-index";

import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey } from "@/api/queries";
import { ConsultationCard } from "@/features/consultation/ConsultationCard";
import { HubCard, SectionHeading, font } from "@/features/hub/parts";
import { go, WRITE_EVO_ROUTE } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { CardSkeleton, InlineAlert } from "@/ui/CardParts";
import { Money } from "@/ui/Money";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { UniversityNotFoundError } from "./api";
import { buildCostView, type CostView } from "./costs-view";
import { ExternalLink } from "./ExternalLink";
import { useFavoriteState } from "./FavoritesContext";
import { useUniversityDetail } from "./hooks";
import { ACTION_BUTTON } from "./look";
import { ProgramSection } from "./ProgramSection";
import { NotFoundBlock } from "./NotFoundBlock";
import { closeCreditPanel } from "./PhotoCredit";
import { usePullRefresh } from "./use-pull-refresh";
import { cityRoute, countryRoute, CreditedPhoto, FavoriteHeart, PathRow, universityUrls, usePhotoPixels } from "./parts";
import { universityPhotoCaption, universityPhotoCredit } from "./photos";
import type { StudentUniversityDetail } from "@web/lib/portal/university-index";
import type { UniversityStrings } from "./model";

export function UniversityScreen() {
  const { id: raw } = useLocalSearchParams<{ id: string }>();
  const id = universityUuid(String(raw ?? ""));
  if (id === null) return <NotFoundBlock />;
  return <UniversityBody id={id} />;
}

function UniversityBody({ id }: { id: string }) {
  const { t, m } = useLang();
  const strings = t("universities");
  const detail = useUniversityDetail(id);
  // Полоса «потянули вниз» горит только у запроса студента: перечитывание карточки после сердечка, «Добавить в мои программы» и возврата
  // в приложение идёт молча (раньше `isRefetching` зажигал её при любом перечитывании).
  const { refreshing, pull } = usePullRefresh(detail.refetch);
  return (
    <Screen topInset={false} tabBar onRefresh={() => void pull()} refreshing={refreshing}>
      {/* Касание содержимого (мимо подписи фото) и начало прокрутки закрывают открытую панель «©». */}
      <View style={{ gap: 16 }} onTouchStart={closeCreditPanel} testID="university-content">
        {detail.error instanceof UniversityNotFoundError ? (
          <NotFoundBlock embedded />
        ) : detail.data ? (
          <DetailView detail={detail.data} strings={strings} onRefresh={() => void detail.refetch()} />
        ) : detail.isError ? (
          <InlineAlert message={m(loadErrorKey(detail.error) === "error.load" ? "uni.unavailable" : loadErrorKey(detail.error))} retryLabel={m("gate.retry")} onRetry={() => void detail.refetch()} testID="detail-error" />
        ) : (
          <HubCard style={{ padding: 16 }}>
            <CardSkeleton label={m("state.loading")} lines={4} testID="detail-loading" />
          </HubCard>
        )}
      </View>
    </Screen>
  );
}

function DetailView({ detail, strings, onRefresh }: { detail: StudentUniversityDetail; strings: UniversityStrings; onRefresh: () => void }) {
  const { lang, t } = useLang();
  const favorites = useFavoriteState();
  const pixels = usePhotoPixels();
  const now = useMemo(() => new Date(), []);
  const { tier } = usePortalApi();
  const { university, country, city, costs } = detail;
  const content = university.content;
  const cost = costs ? buildCostView(costs, content.programs, strings, lang) : null;
  const favored = favorites.isFavored(university.id) ?? detail.favored;
  // Путь, как в вебе (Detail.tsx, `[id]/page.tsx`): «Университеты › Страна › Город»; страна и город - ссылки, название вуза в пути нет (оно в заголовке).
  const crumbs = [
    { label: localizedText(country.name, lang), href: countryRoute(country.code) },
    ...(city ? [{ label: localizedText(city.name, lang), href: cityRoute(country.code, city.key) }] : []),
  ];
  // Шапка с фото есть, только когда есть проверенная копия в нашем бакете: без неё блока нет вовсе (веб: PhotoFigure.tsx, review S3 N6),
  // серая плашка «фото не добавлено» первым экраном ничего не говорила. «©» в нижнем углу фото, подпись фото - его описание из библиотеки.
  const heroUrls = universityUrls(content.photoKey, pixels);
  const heroCredit = universityPhotoCredit(content.photoKey);
  return (
    <>
      <PathRow crumbs={crumbs} strings={strings} />
      <View style={{ gap: 12 }}>
        {heroUrls !== null && heroCredit !== null ? (
          <CreditedPhoto urls={heroUrls} height={190} label={universityPhotoCaption(content.photoKey) ?? content.name} strings={strings} credit={heroCredit} universityName={content.name} placement="bottom" />
        ) : null}
        {/* Название крупно (26: у вузов длинные названия, 30 корня раздела перенесло бы их на 4-5 строк), сердечко справа: его цель
            44 выше строки названия, поэтому оно поднято на полстроки и стоит значком у правого края. */}
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <Text variant="display" accessibilityRole="header" style={{ flex: 1, fontSize: 26, lineHeight: 32 }}>
            {content.name}
          </Text>
          <View style={{ marginTop: -6, marginRight: -10 }}>
            <FavoriteHeart favored={favored} name={content.name} onToggle={() => favorites.toggle(university.id, !favored)} strings={strings} />
          </View>
        </View>
      </View>
      {/* У ссылки на сайт своя высота нажатия 44 pt: снизу у карточки меньше поля, чтобы отступы над текстом и под ссылкой были равны. */}
      <HubCard style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4, gap: 4 }} testID="university-about">
        <Text variant="body">{content.overview}</Text>
        <ExternalLink url={content.websiteUrl} label={strings.website} />
      </HubCard>
      {/* #1356: у клиента с сопровождением один вход к команде - чат «Входящих»; студенту без сопровождения чата нет, у него запрос
          консультации (веб: `consultation` и `writeEvo` в `[id]/page.tsx`). Ключ по вузу: набранное и «Запрос отправлен» не переходят
          на страницу другого вуза. */}
      {tier === "assisted" ? (
        <Button variant="ghost" icon={MessageCircle} label={t("home").writeAction} onPress={() => go(WRITE_EVO_ROUTE)} testID="university-write-evo" style={ACTION_BUTTON} />
      ) : (
        <ConsultationCard key={university.id} variant="university" institutionId={university.id} initialOpenRequest={detail.openConsultation} />
      )}

      {cost ? <CostSection cost={cost} strings={strings} /> : null}

      <ProgramSection detail={detail} strings={strings} now={now} onRefresh={onRefresh} />
      <ExternalLink url={content.sourceUrl} label={strings.cardSource} />
    </>
  );
}

/**
 * «Стоимость»: заголовок над белой карточкой; группы («Обучение», «Общежитие») серой подписью, строки через волосяную линию - что,
 * уточнение, сумма в валюте вуза с периодом и ориентир в USD. Ниже оговорки (учебный год, источник, курс с датой, «окончательную
 * сумму указывает университет») и ссылки на сайт вуза. Читалка слышит строку одной фразой.
 */
function CostSection({ cost, strings }: { cost: CostView; strings: UniversityStrings }) {
  const { tokens } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <SectionHeading title={strings.costsHeading} />
      <HubCard style={{ padding: 16, gap: 16 }} testID="university-costs">
        {cost.groups.map((group) => (
          <View key={group.title} style={{ gap: 10 }} testID="cost-group">
            <Text variant="caption" tone="text2" style={font.label}>
              {group.title}
            </Text>
            {group.rows.map((row, index) => (
              <View
                key={row.id}
                style={{ gap: 2, paddingTop: index === 0 ? 0 : 10, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: tokens.line }}
                accessible
                accessibilityLabel={`${row.label}. ${row.amount} ${row.period}${row.usd ? `. ${row.usd}` : ""}`}
              >
                <Text variant="body" style={font.rowTitle}>
                  {row.label}
                </Text>
                {row.details ? (
                  <Text variant="caption" tone="text2">
                    {row.details}
                  </Text>
                ) : null}
                <Text variant="secondary">
                  <Money weight="semibold">{row.amount}</Money>
                  <Text variant="secondary" tone="text2">
                    {" "}
                    {row.period}
                  </Text>
                </Text>
                {row.usd ? <Money tone="text2">{row.usd}</Money> : null}
              </View>
            ))}
          </View>
        ))}
        {/* Оговорки о стоимости остаются: это честность суммы (ориентир, источник, курс), а не пояснение. */}
        <View style={{ gap: 4 }}>
          {cost.notes.map((note) => (
            <Text key={note} variant="caption" tone="text2">
              {note}
            </Text>
          ))}
        </View>
        {cost.officialUrls.length > 0 ? (
          <View>
            {cost.officialUrls.map((url, index) => (
              <ExternalLink key={url} url={url} label={cost.officialUrls.length === 1 ? strings.costSourceOfficial : `${strings.costSourceOfficial}, ${index + 1}`} />
            ))}
          </View>
        ) : null}
      </HubCard>
    </View>
  );
}
