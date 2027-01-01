// Следующий шаг под репликой Эви (веб: `EviLinks.tsx`): вуз, вузы страны, куратор или консультация. Что предлагать, решает
// сервер (только то, что есть в каталоге, и куратор - лишь клиенту с сопровождением); здесь - значок, подпись и адрес экрана.
import { GraduationCap, MapPin, MessageCircle } from "lucide-react-native";
import { Pressable, View } from "react-native";

import type { EviLink } from "@web/lib/portal/evi";

import { countryRoute, universityRoute } from "@/features/universities/parts";
import { WRITE_EVO_ROUTE } from "@/features/portal/navigation";
import type { PortalStrings } from "@/i18n";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

type Strings = PortalStrings<"professions">;

/** Где просят консультацию клиенты без сопровождения: карточка на «Профиле» (на экранах вузов - своя); экран прокручивает к ней. */
const CONSULTATION_ROUTE = "/profile?to=consultation";

export function eviLinkRoute(link: EviLink): string {
  if (link.kind === "university") return universityRoute(link.id);
  if (link.kind === "country") return countryRoute(link.code);
  return link.kind === "curator" ? WRITE_EVO_ROUTE : CONSULTATION_ROUTE;
}

export function EviLinks({ links, strings, onOpen }: Readonly<{ links: readonly EviLink[]; strings: Strings; onOpen: (route: string) => void }>) {
  const { tokens } = useTheme();
  const { format } = useLang();
  return (
    <View accessibilityLabel={strings["evi.linksLabel"]} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingLeft: 66 }} testID="evi-links">
      {links.map((link) => {
        const label = link.kind === "university" ? link.label
          : link.kind === "country" ? format(strings["evi.linkCountry"], { country: link.label })
          : strings[link.kind === "curator" ? "evi.linkCurator" : "evi.linkConsultation"];
        const Icon = link.kind === "university" ? GraduationCap : link.kind === "country" ? MapPin : MessageCircle;
        const route = eviLinkRoute(link);
        return (
          <Pressable
            key={route}
            accessibilityRole="link"
            // Метка `at`: повторное нажатие снова приведёт к карточке консультации.
            onPress={() => onOpen(link.kind === "consultation" ? `${route}&at=${Date.now()}` : route)}
            testID={`evi-link-${link.kind}`}
            style={({ pressed }) => ({ minHeight: MIN_TARGET, maxWidth: "100%", paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: tokens.radiusChip, borderWidth: 1, borderColor: tokens.controlEdge, backgroundColor: tokens.surface, opacity: pressed ? 0.7 : 1 })}
          >
            <Icon size={18} strokeWidth={2} color={tokens.text} />
            <Text variant="secondary" bold numberOfLines={2} style={{ flexShrink: 1 }}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
