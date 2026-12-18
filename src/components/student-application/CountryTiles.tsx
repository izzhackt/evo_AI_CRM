import Image, { type StaticImageData } from "next/image";
import cn from "./country-photos/cn.webp";
import my from "./country-photos/my.webp";
import ae from "./country-photos/ae.webp";
import tr from "./country-photos/tr.webp";
import it from "./country-photos/it.webp";
import cz from "./country-photos/cz.webp";
import pl from "./country-photos/pl.webp";
import at from "./country-photos/at.webp";
import de from "./country-photos/de.webp";
import { STUDY_COUNTRY_UNDECIDED, studyCountryOptions } from "@/lib/study-countries";

/**
 * Шаг «Страны» анкеты /apply: плитки с фото городов, как на сайте EVO (выбор владельца 18.12,
 * вариант B). Фото — те же, что в блоке стран сайта, и импортируются в код: прокси не отдаёт файлы из public/ без входа. Германия —
 * Берлин, Florian Wehde, Unsplash License (18.12). Страна без фото — тёмная плитка с названием. Фото только для вида: название
 * страны всегда написано словом.
 */
const PHOTO: Readonly<Record<string, StaticImageData>> = { CN: cn, MY: my, AE: ae, TR: tr, IT: it, CZ: cz, PL: pl, AT: at, DE: de };

export function CountryTiles({ locale, selected, onToggle }: {
  locale: string; selected: readonly string[]; onToggle: (code: string) => void;
}) {
  const options = studyCountryOptions(locale, { undecided: true });
  const countries = options.filter((o) => o.code !== STUDY_COUNTRY_UNDECIDED);
  const undecided = options.find((o) => o.code === STUDY_COUNTRY_UNDECIDED);
  return <>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {countries.map(({ code, label }) => {
        const on = selected.includes(code);
        const photo = PHOTO[code];
        return <button key={code} type="button" aria-pressed={on} onClick={() => onToggle(code)}
          className={`relative isolate h-28 overflow-hidden rounded-card bg-neutral-900 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring sm:h-32 ${on ? "ring-[3px] ring-accent ring-offset-2 ring-offset-surface" : ""}`}>
          {photo && <Image src={photo} alt="" fill sizes="(max-width: 640px) 50vw, 280px" className="-z-10 object-cover" />}
          <span aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-transparent from-30% to-black/75" />
          <span className="absolute bottom-3 left-4 right-10 text-lg font-semibold leading-tight text-white">{label}</span>
          <span aria-hidden="true" className={`absolute right-3 top-3 grid size-7 place-items-center rounded-full border-2 text-sm font-bold ${on ? "border-accent bg-accent text-on-accent" : "border-white bg-black/25 text-transparent"}`}>✓</span>
        </button>;
      })}
    </div>
    {undecided && <button type="button" aria-pressed={selected.includes(undecided.code)} onClick={() => onToggle(undecided.code)}
      className={`mt-3 min-h-14 w-full rounded-card border-[1.5px] px-4 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${selected.includes(undecided.code) ? "border-accent bg-accent-weak text-accent-text" : "border-dashed border-control-edge text-fg-2 hover:bg-surface-2"}`}>
      {undecided.label}
    </button>}
  </>;
}
