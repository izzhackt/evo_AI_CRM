import { PageHeader } from "@/components/kit/PageHeader";
import { cn } from "@/lib/utils";

/**
 * Рамка страницы «Нового вида»: те же поля и ширина, что у `PartShell` прежнего вида (1240 px, отступы 16/24),
 * шапка из набора (`PageHeader`) и вертикальный ритм между виджетами 16 px. Страница = эта рамка + виджеты.
 * `back` — возврат к списку над заголовком (как у `PartShell`): страница вложенного уровня не рисует свою рамку.
 */
export function PageShell({
  title,
  leading,
  count,
  meta,
  help,
  helpLabel,
  toolbar,
  actions,
  testId,
  width = "wide",
  back,
  tabs,
  look,
  children,
}: Readonly<{
  title: string;
  /** Картинка перед заголовком — см. `PageHeader`. */
  leading?: React.ReactNode;
  count?: number | null;
  meta?: React.ReactNode;
  help?: React.ReactNode;
  helpLabel?: string;
  /** Поиск и фильтры в одной линии с заголовком — см. `PageHeader`. */
  toolbar?: React.ReactNode;
  actions?: React.ReactNode;
  /** `data-testid` корня страницы — для проверки выпуска. */
  testId?: string;
  /** `full` — без предела ширины: «Календарь» (15.11.2026, как у «Акылмана») с левой панелью занимает всю область. */
  width?: "wide" | "narrow" | "full";
  /** Возврат к списку над заголовком: ссылка или кнопка. */
  back?: React.ReactNode;
  /** Ряд вкладок страницы под шапкой («Финансы»): ссылки с `aria-current`. */
  tabs?: React.ReactNode;
  /** `soft` — облик «Мягкие карточки» («Отчёты» — выбор владельца 14.12.2026; «Сегодня» — предложение 27.12.2026): карточки без рамки с мягкой тенью, см. `reports-overview.css`. */
  look?: "soft";
  children: React.ReactNode;
}>) {
  return (
    <main data-testid={testId} className={cn("mx-auto w-full px-4 py-8 sm:px-6", look === "soft" && "v3-soft-page", width === "narrow" ? "max-w-[860px]" : width === "full" ? "max-w-none" : "max-w-[1240px]")}>
      {back}
      <PageHeader title={title} leading={leading} count={count} meta={meta} help={help} helpLabel={helpLabel} toolbar={toolbar} actions={actions} />
      {tabs ? <div className="mt-4">{tabs}</div> : null}
      <div className="mt-6 grid min-w-0 gap-4">{children}</div>
    </main>
  );
}
