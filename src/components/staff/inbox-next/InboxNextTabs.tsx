import { SectionTabs } from "@/components/kit/SectionTabs";
import type { InboxView } from "@/components/staff/Inbox";

/**
 * Вкладки очереди над поиском: «Мои · Ждут ответа · Все» (решение владельца 11.12.2026). Настоящие ссылки с адресом
 * `?tab=`: страница читается на сервере, как и порядок. Чисел у вкладок нет: список читается постранично, точного числа
 * без отдельного запроса не будет, а выдуманное хуже пустого.
 */
export function InboxNextTabs({ view }: Readonly<{ view: InboxView }>) {
  return (
    <div className="border-b border-border px-3 pt-2" data-testid="v3-inbox-tabs">
      <SectionTabs
        label="Очередь диалогов"
        value={view.tab}
        tabs={[
          { key: "mine", label: "Мои", href: view.tabHrefs.mine },
          { key: "waiting", label: "Ждут ответа", href: view.tabHrefs.waiting },
          { key: "all", label: "Все", href: view.tabHrefs.all },
        ]}
      />
    </div>
  );
}
