"use client";

import { Icon } from "@/components/icons";
import { shortPersonName } from "@/components/staff/queue/person-name";
import type { ViewAsProps } from "@/components/staff/view-as/ViewAsMenu";
import { Button } from "@/components/ui/button";

/** Полоса над страницей, пока администратор смотрит чужими глазами: видно, чьими, и как выйти. */
export function ViewAsBar({ name, exitAction }: Readonly<Pick<ViewAsProps, "exitAction"> & { name: string }>) {
  return (
    <div
      role="region"
      aria-label="Просмотр как сотрудник"
      data-testid="view-as-bar"
      className="sticky top-0 z-20 flex shrink-0 items-center gap-3 border-b-2 border-fg bg-surface px-5 py-2"
    >
      <Icon name="eye" size={18} className="shrink-0 text-fg" />
      <p className="t-body-compact min-w-0 flex-1 truncate text-fg">
        Вы смотрите как <strong className="font-semibold" title={name}>{shortPersonName(name)}</strong>
        <span className="text-fg-2"> · только просмотр</span>
      </p>
      <form action={exitAction}>
        <Button type="submit" variant="outline">Выйти из просмотра</Button>
      </form>
    </div>
  );
}
