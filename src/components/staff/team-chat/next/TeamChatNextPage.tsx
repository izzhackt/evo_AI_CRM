import { PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";

import { TeamChat } from "../TeamChat";

/**
 * «Командный чат» на весь экран (решение владельца 11.12.2026, как «WhatsApp»): без шапки страницы и карточки, каналы и переписка
 * лежат прямо на области содержимого, заголовок и «?» — сверху колонки каналов (`TeamChatHeading`). Движок чата (опрос, живые
 * обновления, черновики, отметки просмотра, удаление) не менялся; у чата только `frame="card"`. Высоту даёт `h-dvh`: staff.css
 * вычитает верхнюю строку и вкладки телефона. На телефоне, пока открыта переписка, колонка каналов остаётся только для читалки.
 */
export function TeamChatNextPage(props: Readonly<React.ComponentProps<typeof TeamChat>>) {
  return (
    <main aria-label="Командный чат" data-testid="v3-team-chat-next" className="v3-team-chat-frame flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-surface">
      <TeamChat {...props} frame="card" />
    </main>
  );
}

/** Канал не прочитался: причина на виду (`role="alert"`), «Обновить канал» — ссылка на тот же канал; рамка страницы новая. */
export function TeamChatNextFailure({ text, retryHref }: Readonly<{ text: string; retryHref: string }>) {
  return (
    <PageShell title="Командный чат" testId="v3-team-chat-next-failure">
      <div className="grid justify-items-start gap-3 rounded-card border border-border bg-surface p-5">
        <p role="alert" className="t-body-compact text-danger">{text}</p>
        <Button variant="outline" asChild><a href={retryHref}>Обновить канал</a></Button>
      </div>
    </PageShell>
  );
}
