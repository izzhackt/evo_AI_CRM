import { PageHeader } from "@/components/kit/PageHeader";
import { cn } from "@/lib/utils";

/**
 * Страница до низа окна (27.12.2026): содержимое помечает себя `data-profile-fill`, и в две колонки (`@4xl`) страница не
 * прокручивается — высота окна делится между шапкой и колонками, прокрутка внутри них. Без метки всё как обычно.
 */
const FILL_MAIN = "@4xl:has-data-profile-fill:flex @4xl:has-data-profile-fill:h-dvh @4xl:has-data-profile-fill:flex-col @4xl:has-data-profile-fill:pb-0";
const FILL_BODY = "@4xl:has-data-profile-fill:min-h-0 @4xl:has-data-profile-fill:flex-1 @4xl:has-data-profile-fill:grid-rows-[minmax(0,1fr)] "
  + "@4xl:has-data-profile-fill:[&>div]:flex @4xl:has-data-profile-fill:[&>div]:min-h-0 @4xl:has-data-profile-fill:[&>div]:flex-col";

/**
 * Рамка страницы лида и дела в «Новом виде»: ширина и поля те же, что у `PageShell` (1240 px, 16/24), плотная шапка
 * рабочей карточки (как `PartShell dense`), над именем - возврат к списку (его нет у `PageShell`, поэтому рамка своя,
 * а шапка - из набора). Имя - единственный `h1`, действия карточки - в `actions` (главное - одно, красное).
 */
export function ProfileNextShell({
  title,
  back,
  actions,
  children,
}: Readonly<{
  title: string;
  back?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}>) {
  return (
    <main className={cn("mx-auto w-full max-w-[1240px] px-4 pb-8 pt-4 sm:px-6", FILL_MAIN)} data-testid="v3-profile-next">
      {/* Обёртка держит ссылку «назад» по ширине текста, когда `main` становится колонкой. */}
      {back ? <div>{back}</div> : null}
      <PageHeader title={title} actions={actions} />
      <div className={cn("mt-4 grid min-w-0 grid-cols-1 gap-4", FILL_BODY)}>{children}</div>
    </main>
  );
}
