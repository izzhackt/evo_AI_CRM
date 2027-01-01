import { GraduationCap, MapPin, MessageCircle } from "lucide-react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import type { EviLink } from "@/lib/portal/evi";
import { formatPortalString, type PortalStrings } from "@/lib/portal/i18n";
import { countryHref, universityHref } from "@/lib/portal/university-index";
import { WRITE_EVO_HREF } from "@/lib/portal/write-evo";

type Strings = PortalStrings<"professions">;

/** Где просят консультацию клиенты без сопровождения: карточка на «Профиле» (на страницах вузов — своя). */
const CONSULTATION_HREF = "/portal/profile#portal-profile-consultation";

function view(link: EviLink, strings: Strings) {
  if (link.kind === "university") return { href: universityHref(link.id), label: link.label, Icon: GraduationCap };
  if (link.kind === "country") {
    return { href: countryHref(link.code), label: formatPortalString(strings["evi.linkCountry"], { country: link.label }), Icon: MapPin };
  }
  if (link.kind === "curator") return { href: WRITE_EVO_HREF, label: strings["evi.linkCurator"], Icon: MessageCircle };
  return { href: CONSULTATION_HREF, label: strings["evi.linkConsultation"], Icon: MessageCircle };
}

/** Следующий шаг под репликой Эви: переходы, а не действия, — поэтому ссылки, а не кнопки. */
export function EviLinks({ links, strings }: Readonly<{ links: readonly EviLink[]; strings: Strings }>) {
  return (
    <ul className="pt-evi-links" aria-label={strings["evi.linksLabel"]}>
      {links.map((link) => {
        const { href, label, Icon } = view(link, strings);
        return (
          <li key={href}>
            <IntentPrefetchLink href={href} className="pt-evi-chip">
              <Icon size={18} strokeWidth={2} aria-hidden="true" />
              {label}
            </IntentPrefetchLink>
          </li>
        );
      })}
    </ul>
  );
}
