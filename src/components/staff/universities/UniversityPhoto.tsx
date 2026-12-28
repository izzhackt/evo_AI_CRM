import { Icon } from "@/components/icons";
import { UniversityPhotoFrame } from "@/components/platform/universities/UniversityPhotoFrame";
import { UNIVERSITY_PHOTOS, type UniversityContent } from "@/lib/platform-university-catalog";
import { isAgencyMediaLicense } from "@/lib/university-photo-rights";
import { universityPhotoSrcSet, universityPhotoUrl } from "@/lib/university-photo-url";
import { photoAuthorRu, photoLicenseRu } from "@/lib/v3/university-view";

/**
 * Реальное фото кампуса (Э6, 27.09.2026).
 *
 * - `thumb` — 48 px в строке таблицы «Университетов». Рядом стоит название,
 *   поэтому фото — украшение (`alt=""`); авторство — на странице
 *   университета, куда ведёт строка (ссылка на страницу с атрибуцией —
 *   допустимый для CC способ указать автора).
 * - `side` — плитка 4:3 сбоку в предпросмотре карточки у Admin (`UniversityContentView`: проверка черновика и номера
 *   наборов); под ней одна короткая строка авторства по-русски — автор со ссылкой на источник
 *   (английские пометки при имени переведены), лицензия со ссылкой, «кадрировано» (фото обрезано под рамку).
 *   Нет фото — подпись «Проверенное фото кампуса пока не добавлено», как было.
 * - Фото категории «с сайта агентства» (`agency_media_owner_accepted`, решение владельца 07.12.2026) подписи не имеет вообще:
 *   «У фото нет подписей» (docs/design/v3/product.md); источник и дата лежат только в данных.
 * - `card` — шапка карточки каталога (28.12.2026), 168 px во всю ширину. Название стоит под фото, поэтому `alt=""` и без строки
 *   авторства, как у `thumb`; нет фото — нейтральное место той же высоты, чтобы ряд карточек не прыгал.
 * - `cover` — обложка карточки «Об университете» во всю её ширину (25.11.2026), та же строка авторства; нет фото
 *   или оно не загрузилось — места под него нет.
 */
export function UniversityPhoto({ content, variant }: { content: Pick<UniversityContent, "photoKey">; variant: "thumb" | "card" | "side" | "cover" }) {
  const photo = content.photoKey ? UNIVERSITY_PHOTOS[content.photoKey] : null;
  // PORT-9d: managed-URL после migrated=true в манифесте, иначе прежний hotlink; файл владельца без копии в бакете - null.
  const src = universityPhotoUrl(content.photoKey);
  if (variant === "thumb") {
    const empty = "grid size-12 shrink-0 place-items-center rounded-nav border border-border bg-surface-2 text-fg-3";
    if (!photo || src === null) {
      return <span aria-hidden="true" className={empty}><Icon name="building" size={20} /></span>;
    }
    return (
      <UniversityPhotoFrame src={src} srcSet={universityPhotoSrcSet(content.photoKey, [96, 160])} sizes="48px" alt="" className="size-12 shrink-0 overflow-hidden rounded-nav border border-border bg-surface-2" imageClassName="size-full object-cover" emptyClassName={empty} failedText="">
        {null}
      </UniversityPhotoFrame>
    );
  }
  if (variant === "card") {
    const empty = "grid h-42 place-items-center bg-surface-2 text-fg-3";
    if (!photo || src === null) return <span aria-hidden="true" className={empty}><Icon name="building" size={32} /></span>;
    return (
      <UniversityPhotoFrame src={src} srcSet={universityPhotoSrcSet(content.photoKey, [320, 640, 960])} sizes="(min-width: 1024px) 320px, 50vw" alt="" className="h-42 bg-surface-2" imageClassName="size-full object-cover" emptyClassName={empty} failedText="">
        {null}
      </UniversityPhotoFrame>
    );
  }
  if (variant === "side") {
    const emptyClassName = "flex aspect-[4/3] items-center justify-center rounded-card border border-border bg-surface-2 px-6 text-center t-body-compact text-fg-3";
    if (!photo || src === null) return <div className={emptyClassName}>Проверенное фото кампуса пока не добавлено</div>;
    return (
      <UniversityPhotoFrame src={src} srcSet={universityPhotoSrcSet(content.photoKey, [480, 800])} sizes="(min-width: 1024px) 320px, 100vw" priority alt={photo.caption} className="min-w-0" imageClassName="aspect-[4/3] w-full rounded-card border border-border bg-surface-2 object-cover" emptyClassName={emptyClassName} failedText="Не удалось загрузить фото кампуса">
        {!isAgencyMediaLicense(photo.license) && (
          <figcaption className="t-meta mt-1.5 text-fg-3 [overflow-wrap:anywhere]" data-photo-credit="">
          Фото: <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-fg">{photoAuthorRu(photo.author)}<span className="sr-only"> (в новой вкладке)</span></a>
          {" · "}
          <a href={photo.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-fg">{photoLicenseRu(photo.license)}<span className="sr-only"> (в новой вкладке)</span></a>
          {" · кадрировано"}
        </figcaption>
        )}
      </UniversityPhotoFrame>
    );
  }
  // 25.11.2026: нет фото или оно не загрузилось — места под него нет (серая плитка с подписью занимала полэкрана телефона);
  // карточка «Об университете» тогда во всю ширину (`.v3-uni-photo` — признак, что фото есть, см. `UniversityDetailNext`).
  if (!photo || src === null) return null;
  return (
    <UniversityPhotoFrame src={src} srcSet={universityPhotoSrcSet(content.photoKey, [480, 960, 1440])} sizes="(min-width: 1024px) 960px, 100vw" priority alt={photo.caption} className="v3-uni-photo min-w-0" imageClassName="aspect-[16/9] max-h-80 w-full bg-surface-2 object-cover @3xl:aspect-[5/2]" emptyClassName="hidden" failedText="">
      {!isAgencyMediaLicense(photo.license) && (
        <figcaption className="t-caption px-4 pt-2 text-fg-3 [overflow-wrap:anywhere] sm:px-5" data-photo-credit="">
        Фото: <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-fg">{photoAuthorRu(photo.author)}<span className="sr-only"> (в новой вкладке)</span></a>
        {" · "}
        <a href={photo.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-fg">{photoLicenseRu(photo.license)}<span className="sr-only"> (в новой вкладке)</span></a>
        {" · кадрировано"}
      </figcaption>
      )}
    </UniversityPhotoFrame>
  );
}
