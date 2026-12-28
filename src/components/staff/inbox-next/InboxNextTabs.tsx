import { SectionTabs } from "@/components/kit/SectionTabs";
import type { InboxView } from "@/components/staff/Inbox";

/**
 * Вкладки очереди над поиском: «Мои · Все» (11.12.2026; «Ждут ответа» владелец убрал 27.12.2026 — это то же, что
 * порядок «Неотвеченные»). Настоящие ссылки с адресом `?tab=`: страница читается на сервере, как и порядок. Чисел у
 * вкладок нет: список читается постранично, точного числа без отдельного запроса не будет, а выдуманное хуже пустого.
 * У куратора вкладок нет: в списке только чаты его студентов (28.12.2026).
 */
export function InboxNextTabs({ view }: Readonly<{ view: InboxView }>) {
  if (view.tabHrefs === null) return null;
  return (
    <div className="border-b border-border px-3 pt-2" data-testid="v3-inbox-tabs">
      <SectionTabs
        label="Очередь диалогов"
        value={view.tab}
        tabs={[
          { key: "mine", label: "Мои", href: view.tabHrefs.mine },
          { key: "all", label: "Все", href: view.tabHrefs.all },
        ]}
      />
    </div>
  );
}
