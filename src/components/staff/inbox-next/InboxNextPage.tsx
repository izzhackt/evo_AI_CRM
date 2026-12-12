import Link from "next/link";

import { EmptyState } from "@/components/kit/EmptyState";
import { Button } from "@/components/ui/button";
import { inboxNotConnected } from "@/components/staff/Inbox";

import { InboxHeading } from "./InboxHeading";
import { InboxNextView } from "./InboxNextView";
import type { InboxNextThreadProps } from "./InboxNextThread";

/**
 * «WhatsApp» нового вида целиком, на весь экран (решение владельца 11.12.2026): без шапки страницы и карточки, список и
 * чат занимают область содержимого от края до края (у `main` отступов нет), заголовок и «?» — сверху колонки списка.
 * Либо честное «не подключён» (ссылка на настройки — только у Администратора вне просмотра роли, её даёт страница),
 * либо рабочая область. Показывается через `InboxNextLazy`; данные и права страница читает до этого.
 */
export function InboxNextPage({ count, settingsHref, ...props }: Readonly<{ count: number | null; settingsHref: string | null } & InboxNextThreadProps>) {
  const notConnected = inboxNotConnected(props.view);
  return (
    <main data-testid="v3-whatsapp-next" className="v3-inbox-frame flex w-full flex-col md:min-h-0 md:flex-1">
      {notConnected ? (
        <section className="flex min-h-0 flex-1 flex-col bg-surface" data-testid="v3-inbox-not-connected" data-source="supabase-platform">
          <InboxHeading title="WhatsApp" count={count} />
          <EmptyState
            // Тому, кто подключает (есть «Открыть настройки»), — к нему, а не о нём в третьем лице (чек-лист 23.11).
            title={settingsHref ? "WhatsApp не подключён — подключите в настройках" : "WhatsApp не подключён к CRM — подключает Администратор"}
            action={settingsHref ? <Button variant="outline" asChild><Link href={settingsHref} data-testid="v3-inbox-settings">Открыть настройки</Link></Button> : undefined}
          />
        </section>
      ) : (
        <InboxNextView count={count} {...props} />
      )}
    </main>
  );
}
