// Лицензии и источники раздела «Учёба»: задания и учебники открытых предметов (веб: /portal/csca/licenses), MathJax
// (Apache-2.0), шрифты, фото. Новый вид (01.12.2026, как «Учёба»): строки лицензий через волосяную линию в одной белой
// карточке, авторы фото - строками-ссылками во второй.
import { Fragment } from "react";
import { Linking, View } from "react-native";

import { CSCA_CC_BY_URL, cscaTextbooks } from "@web/lib/portal/csca-credits";
import { CSCA_OVERVIEW_PHOTOS } from "@web/lib/portal/csca-overview";

import { HubCard } from "@/features/hub/parts";
import { CARD_PAD, Divider } from "@/features/learning/csca/parts";
import { useCscaSubjects } from "@/features/learning/queries";
import { StackPage, SubHeader, useBack } from "@/features/learning/ui";
import { useLang } from "@/i18n/LangProvider";
import { LinkButton } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function CscaLicensesScreen() {
  const { m, t } = useLang();
  const back = useBack("/csca");
  const c = t("csca");
  const books = cscaTextbooks(useCscaSubjects().data ?? ["math"]);
  const lines = ["learn.licenseMathjax", "learn.licensePhotos", "learn.licenseFonts", "learn.licenseOnet", "learn.licenseTests"] as const;
  const openUrl = (url: string) => void Linking.openURL(url).catch(() => undefined);
  return (
    <StackPage header={<SubHeader title={m("learn.licensesTitle")} onBack={back} backLabel={c.backToHome} testID="licenses-title" />} testID="licenses-screen">
      <HubCard style={{ overflow: "hidden" }}>
        <Text variant="secondary" style={{ paddingHorizontal: CARD_PAD, paddingVertical: 12 }}>
          {c["credits.own"]}
        </Text>
        {books.length > 0 ? (
          <>
            <Divider />
            <View style={{ paddingHorizontal: CARD_PAD, paddingVertical: 12, gap: 8 }} testID="licenses-textbooks">
              <Text variant="secondary">{c["credits.adapted"]}</Text>
              {books.map((book) => (
                <View key={book.url} style={{ gap: 2 }}>
                  <LinkButton label={book.title} onPress={() => openUrl(book.url)} />
                  <Text variant="caption" tone="text2" accessibilityLanguage="en">
                    {book.authors}. {book.publisher}.
                  </Text>
                  <LinkButton label={book.licence} onPress={() => openUrl(CSCA_CC_BY_URL)} />
                </View>
              ))}
            </View>
          </>
        ) : null}
        {lines.map((key) => (
          <Fragment key={key}>
            <Divider />
            <Text variant="secondary" style={{ paddingHorizontal: CARD_PAD, paddingVertical: 12 }}>
              {m(key)}
            </Text>
          </Fragment>
        ))}
      </HubCard>
      <HubCard style={{ overflow: "hidden" }}>
        {CSCA_OVERVIEW_PHOTOS.map((p, index) => (
          <Fragment key={p.key}>
            {index > 0 ? <Divider /> : null}
            <View style={{ paddingHorizontal: CARD_PAD }}>
              <LinkButton label={`${p.author}: ${p.licence}`} onPress={() => openUrl(p.sourceUrl)} />
            </View>
          </Fragment>
        ))}
      </HubCard>
    </StackPage>
  );
}
