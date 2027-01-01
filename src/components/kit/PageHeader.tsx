import { HelpTip } from "@/components/kit/HelpTip";
import { cn } from "@/lib/utils";

/**
 * Шапка страницы «Нового вида»: заголовок, не больше одной группы действий и (если нужно) «?» с пояснением.
 * Разметка повторяет глубину прежней шапки (`h1.t-page-title` — прямой потомок первого потомка корня:
 * корень > div > h1): на неё опираются отступ сверху и телефонные правила оболочки в staff.css
 * (`main:has(> div:first-child > div:first-child > h1.t-page-title)`). Поэтому «?» и вторичная строка стоят в том
 * же блоке рядом с `h1`, а не во вложенном ряду. Главное действие страницы — одна красная кнопка в
 * `actions`; остальное — нейтральное.
 *
 * С картинкой `leading` («Директор / Аналитик» шириной 250 px рядом с маскотом и «?» на телефоне не помещается в одну строку)
 * ряд не переносится: название сужается и переходит на вторую строку само, а «?» и картинка остаются по краям,
 * вместо «?» на отдельной строке и шапки выше на 8–44 px. Со вторичной строкой `meta` ряд переносится, как прежде.
 */
export function PageHeader({
  title,
  leading,
  count,
  meta,
  help,
  helpLabel,
  helpClassName,
  toolbar,
  actions,
  className,
}: Readonly<{
  title: string;
  /** Картинка перед заголовком (маскот агента); декоративная — заголовок говорит сам. */
  leading?: React.ReactNode;
  /** Размер того, что показано; null/undefined — считать нечего, число не рисуется. */
  count?: number | null;
  /** Вторичная строка под заголовком (`t-meta`): например, дата. */
  meta?: React.ReactNode;
  /** Пояснение страницы: уходит за «?», на экране его нет. */
  help?: React.ReactNode;
  helpLabel?: string;
  /**
   * Классы кнопки «?». Хозяин, который прячет шапку только от глаз (`sr-only`, обрезка), прячет и «?» через `hidden`
   * (display: none): невидимая кнопка в порядке табуляции — фокус без видимого кольца.
   */
  helpClassName?: string;
  /**
   * Поиск и фильтры в одной линии с заголовком и действием, как в amoCRM («Воронка продаж», 25.12.2026). Когда область уже 58rem
   * (планшет, телефон), они стоят строкой ниже. Поля выше заголовка на 12 px: линия поднята на 6 px, и заголовок остаётся на высоте логотипа.
   */
  toolbar?: React.ReactNode;
  /** Одна группа действий справа; на узком экране переносится под заголовок. */
  actions?: React.ReactNode;
  className?: string;
}>) {
  const inline = Boolean(leading) && !meta;
  return (
    <div data-slot="page-header" className={cn("flex flex-wrap items-start justify-between gap-4", toolbar && "-mt-1.5", className)}>
      {/* Имя без пробелов переносится, а не уезжает за край: `anywhere` уменьшает и минимальную ширину заголовка. */}
      <div className={cn("flex min-w-0 items-center gap-x-2 gap-y-1", inline ? "flex-nowrap" : "flex-wrap [overflow-wrap:anywhere]", toolbar && "min-h-11")}>
        {leading}
        <h1 className={cn("t-page-title text-fg", inline && "min-w-0")}>
          {title}
          {/* Пробел — в том же куске текста, что и число: отдельный пробел Chrome теряет после отрисовки на сервере, и
              читалка читает название и число одним словом. */}
          {typeof count === "number" ? <span className="ml-1 font-normal tabular-nums text-fg-3">{` ${count}`}</span> : null}
        </h1>
        {help ? <HelpTip label={helpLabel ?? `Пояснение: ${title}`} className={helpClassName}>{help}</HelpTip> : null}
        {meta ? <p className="t-meta basis-full text-fg-3">{meta}</p> : null}
      </div>
      {toolbar ? <div className="order-last min-w-0 basis-full @[58rem]:order-none @[58rem]:flex-1 @[58rem]:basis-0">{toolbar}</div> : null}
      {actions ? <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
