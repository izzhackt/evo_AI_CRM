import { SectionTabsInPlace } from "@/components/kit/SectionTabsInPlace";
import { QueueViewTabs } from "@/components/staff/queue/QueueViewTabs";
import { cn } from "@/lib/utils";

export type SectionTab = Readonly<{
  key: string;
  label: string;
  /** Подсказка ссылки: полное имя, когда на вкладке короткое. */
  title?: string;
  /** Число у вкладки; `null` — числа в данных нет, не рисуется. */
  count?: number | null;
  /** Адрес вкладки (`?tab=`): переход по ссылке. Если он есть у всех вкладок, это ряд ссылок. */
  href?: string;
  /** Содержимое для вкладок без адреса (переключаются на месте). */
  content?: React.ReactNode;
}>;

/**
 * Разделы карточки. Два вида:
 *  - у каждой вкладки есть `href` — ряд настоящих ссылок с `aria-current` (`QueueViewTabs`): вкладку можно
 *    переслать, вернуться кнопкой «Назад», открыть без JavaScript; текущую задаёт `value`. Так устроены
 *    профиль и страница агента, и CLAUDE.md требует оставить переходы ссылками. С `onValueChange` ссылка переключает на месте
 *    («Сегодня»: списки людей уже на странице), а адрес меняет сама страница;
 *  - иначе — вкладки на месте (Radix): `content` у каждой, `value`/`onValueChange` или `defaultValue`.
 * Набор вкладок зависит от человека/записи: вкладку, которой нет, не передают (пустой вкладки с объяснением нет).
 */
export function SectionTabs({
  label,
  tabs,
  value,
  defaultValue,
  onValueChange,
  className,
  focusable = false,
  pinnedKey,
  look,
}: Readonly<{
  label: string;
  tabs: readonly SectionTab[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  className?: string;
  /** Ряд ссылок принимает фокус сам (профиль): на него возвращается фокус после ответа в панели. */
  focusable?: boolean;
  /** Ряд ссылок: вкладка с этим ключом стоит справа вне прокрутки и видна на любой ширине. */
  pinnedKey?: string;
  /** Ряд ссылок: `segments` — короткий ряд одной плашкой, стоит в линии с заголовком страницы («База знаний»). */
  look?: "segments";
}>) {
  if (tabs.length > 0 && tabs.every((tab) => tab.href)) {
    return (
      <div className={cn("min-w-0", className)}>
        <QueueViewTabs
          label={label}
          focusable={focusable}
          pinnedKey={pinnedKey}
          look={look}
          onSelect={onValueChange}
          tabs={tabs.map((tab) => ({ key: tab.key, label: tab.label, title: tab.title, href: tab.href ?? "#", count: tab.count ?? null, current: tab.key === value }))}
        />
      </div>
    );
  }
  return <SectionTabsInPlace tabs={tabs} label={label} value={value} defaultValue={defaultValue} onValueChange={onValueChange} className={className} />;
}
