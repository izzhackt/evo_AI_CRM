import { Icon } from "@/components/icons";
import { UniversityPhotoFrame } from "@/components/platform/universities/UniversityPhotoFrame";
import { isStudyCountryCode } from "@/lib/study-countries";
import { countryHref } from "@/lib/university-geo-groups";

import { PhotoCard } from "./PhotoCard";
import { universitiesWord } from "./UniversityGeoViews";

export type CountryCardModel = Readonly<{
  code: string;
  name: string;
  count: number | null;
  photo: Readonly<{ src: string; srcSet: string | null }> | null;
}>;

const EMPTY = "grid aspect-[8/5] place-items-center bg-surface-2 text-fg-3";

/** Название стоит под фото, поэтому `alt=""`. Нет фото или оно не загрузилось — нейтральное место той же высоты. */
function CountryPhoto({ photo }: Readonly<{ photo: CountryCardModel["photo"] }>) {
  if (photo === null) return <span aria-hidden="true" className={EMPTY}><Icon name="building" size={32} /></span>;
  return (
    <UniversityPhotoFrame src={photo.src} srcSet={photo.srcSet} sizes="(min-width: 1024px) 320px, 50vw" alt="" className="aspect-[8/5] bg-surface-2"
      imageClassName="size-full object-cover" emptyClassName={EMPTY} failedText="">
      {null}
    </UniversityPhotoFrame>
  );
}

/** Страны каталога карточками с фото, в том же виде, что карточки вузов. */
export function CountryCards({ countries }: Readonly<{ countries: readonly CountryCardModel[] }>) {
  return (
    <ul className="grid list-none grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))] gap-4 p-0" data-testid="university-country-cards">
      {countries.map(({ code, name, count, photo }) => (
        <PhotoCard key={code} data-country={code} href={countryHref(code)} name={name} photo={<CountryPhoto photo={photo} />} hidden={!isStudyCountryCode(code)}>
          <p className="mt-1 t-body-compact leading-5! tabular-nums text-fg-2">{count === null ? "Число вузов не определено" : `${count} ${universitiesWord(count)}`}</p>
        </PhotoCard>
      ))}
    </ul>
  );
}
