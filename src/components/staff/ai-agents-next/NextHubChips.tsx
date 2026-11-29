import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Примеры поручений выбранного агента (`AI_AGENT_STARTERS`): пример кладётся в поле, а не отправляется. На компьютере —
 * пилюли внутри карточки поручения, на телефоне — прокручиваемый ряд под ней (у ряда фокус и имя: клавиатура его листает).
 * Цель нажатия — 44 px, рисуется пилюля 32 px.
 */
export function NextHubChips({ starters, onPick, phone = false }: Readonly<{ starters: readonly string[]; onPick: (text: string) => void; phone?: boolean }>) {
  if (starters.length === 0) return null;
  return (
    <ul
      aria-label="Примеры поручений"
      tabIndex={phone ? 0 : undefined}
      data-testid={phone ? "v3-aia-chips-phone" : "v3-aia-chips"}
      className={cn(
        "flex",
        phone
          ? "-mx-4 -mt-2 gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] focus-visible:-outline-offset-2 @2xl:hidden [&::-webkit-scrollbar]:hidden"
          : "hidden flex-wrap gap-x-1.5 px-[1.125rem] pb-1 @2xl:flex",
      )}
    >
      {starters.map((starter) => (
        <li key={starter} className="shrink-0">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onPick(starter)}
            className="group/chip h-11 border-0 bg-transparent px-0 hover:bg-transparent"
          >
            <span
              className={cn(
                "inline-flex h-8 items-center rounded-full px-3 t-caption text-fg-2 transition-colors duration-150 group-hover/chip:bg-surface-2 group-hover/chip:text-fg motion-reduce:transition-none",
                phone ? "border border-border bg-transparent" : "bg-bg",
              )}
            >
              {starter}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
