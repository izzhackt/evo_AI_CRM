import { HelpTip } from "@/components/kit/HelpTip";
import { cn } from "@/lib/utils";

const HELP = "Чаты WhatsApp продаж: слева диалоги, справа переписка. «Неотвеченные» ставят выше клиентов, которые написали последними. Здесь отображаются диалоги, к которым у вас есть доступ.";

/**
 * Единственный `h1` страницы «WhatsApp»: стоит сверху колонки списка («WhatsApp (?)» и число диалогов), отдельной
 * шапки страницы нет. `hidden` — на узком экране открытый диалог забирает окно: заголовок остаётся для читалки
 * (`sr-only`), «?» уходит из порядка табуляции вместе с ним (`display: none`, иначе фокус без видимого кольца).
 */
export function InboxHeading({ title, count, hidden = false }: Readonly<{ title: string; count: number | null; hidden?: boolean }>) {
  return (
    <div className={cn("flex shrink-0 items-center gap-2 px-4 pb-1 pt-4", hidden && "@max-4xl:sr-only")}>
      <h1 className="t-section text-fg">
        {title}
        {typeof count === "number" ? <span className="ml-2 font-normal tabular-nums text-fg-3">{count}</span> : null}
      </h1>
      <HelpTip label={`Пояснение: ${title}`} className={hidden ? "@max-4xl:hidden" : undefined}>{HELP}</HelpTip>
    </div>
  );
}
