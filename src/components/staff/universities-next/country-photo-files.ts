import type { StaticImageData } from "next/image";

import at from "@/components/student-application/country-photos/at.webp";
import de from "@/components/student-application/country-photos/de.webp";
import pl from "@/components/student-application/country-photos/pl.webp";
import au from "@/content/countries/photos/au.webp";
import cy from "@/content/countries/photos/cy.webp";
import fr from "@/content/countries/photos/fr.webp";
import gb from "@/content/countries/photos/gb.webp";
import kr from "@/content/countries/photos/kr.webp";
import mt from "@/content/countries/photos/mt.webp";
import us from "@/content/countries/photos/us.webp";

/**
 * Снимки стран, у которых нет фото в базе. Польша, Австрия и Германия — те же файлы, что в анкете /apply; у остальных автор и лицензия записаны в
 * `src/content/countries/photos.json`.
 */
const FILES: Readonly<Record<string, StaticImageData>> = { AT: at, AU: au, CY: cy, DE: de, FR: fr, GB: gb, KR: kr, MT: mt, PL: pl, US: us };

export function countryPhotoFile(code: string) {
  const file = FILES[code];
  return file ? { src: file.src, srcSet: null } : null;
}
