"use client";

import { BellPlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import { shiftDay } from "@/components/staff/calendar/types";
import { openTaskComposer } from "@/components/staff/tasks/task-composer-context";
import { Button } from "@/components/ui/button";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";

/**
 * «Напомнить через 2 дня» (решение владельца 11.12.2026): открывает единственный диалог «Новая задача» оболочки, уже
 * заполненный лидом и сроком; сотрудник проверяет и создаёт сам — ничего не создаётся одним щелчком. Нет диалога на
 * странице — прежняя ссылка создания задачи.
 */
export function LeadPaneRemind({ leadId, version, name }: Readonly<{ leadId: string; version: string; name: string | null }>) {
  const router = useRouter();
  return (
    <Button
      type="button" variant="outline" className="w-full" data-testid="v3-lead-pane-remind"
      onClick={(event) => {
        const dueDay = shiftDay(dayInOrganizationTimezone(new Date()), 2);
        if (!openTaskComposer({ lead: { id: leadId, version, name }, dueDay }, event.currentTarget)) router.push("/tasks?create=staff");
      }}
    >
      <BellPlusIcon aria-hidden="true" />
      Напомнить через 2 дня
    </Button>
  );
}
