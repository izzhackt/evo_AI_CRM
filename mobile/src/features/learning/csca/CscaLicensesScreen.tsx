// Лицензии и источники раздела «Учёба»: MathJax (Apache-2.0), шрифты, фото, контент. Новый вид (01.12.2026, как «Учёба»):
// строки лицензий через волосяную линию в одной белой карточке, авторы фото - строками-ссылками во второй.
import { Fragment } from "react";
import { Linking, View } from "react-native";

import { CSCA_OVERVIEW_PHOTOS } from "@web/lib/portal/csca-overview";

import { HubCard } from "@/features/hub/parts";
import { CARD_PAD, Divider } from "@/features/learning/csca/parts";
import { StackPage, SubHeader, useBack } from "@/features/learning/ui";
import { useLang } from "@/i18n/LangProvider";
import { LinkButton } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function CscaLicensesScreen() {
  const { m, t } = useLang();
  const back = useBack("/csca");
  const c = t("csca");
  const lines = ["learn.licenseMathjax", "learn.licenseTasks", "learn.licensePhotos", "learn.licenseFonts", "learn.licenseOnet", "learn.licenseTests"] as const;
  return (
    <StackPage header={<SubHeader title={m("learn.licensesTitle")} onBack={back} backLabel={c.backToHome} testID="licenses-title" />} testID="licenses-screen">
      <HubCard style={{ overflow: "hidden" }}>
        {lines.map((key, index) => (
          <Fragment key={key}>
            {index > 0 ? <Divider /> : null}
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
              <LinkButton label={`${p.author}: ${p.licence}`} onPress={() => void Linking.openURL(p.sourceUrl).catch(() => undefined)} />
            </View>
          </Fragment>
        ))}
      </HubCard>
    </StackPage>
  );
}
