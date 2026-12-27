import { Badge } from "@/components/ui/badge";

/** Цвет «таблетки» валюты — как в таблице отдела; цвета в `staff.css` (`--currency-*`), слово валюты всегда на виду. */
const TONE: Readonly<Record<string, string>> = {
  USD: "bg-[var(--currency-usd-weak)] text-[var(--currency-usd)]",
  KGS: "bg-[var(--currency-kgs-weak)] text-[var(--currency-kgs)]",
  EUR: "bg-[var(--currency-eur-weak)] text-[var(--currency-eur)]",
  RUB: "bg-[var(--currency-rub-weak)] text-[var(--currency-rub)]",
};

export function SalesCurrencyPill({ currency }: Readonly<{ currency: string | null }>) {
  if (!currency) return null;
  return <Badge variant="ghost" data-currency={currency} className={`min-w-12 hover:bg-transparent ${TONE[currency] ?? "bg-surface-2 text-fg-2"}`}>{currency}</Badge>;
}
