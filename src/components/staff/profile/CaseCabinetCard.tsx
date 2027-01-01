import type { ReactNode } from "react";

import { cn } from "@/components/ui";
import { cabinetWords } from "@/lib/v3/cabinet-wording";

import { StatusChip } from "../blocks/StatusChip";
import { NamedCard } from "./next/NamedCard";
import { CASE_CABINET_ID, type CabinetCardView } from "./cabinet-card-view";

/**
 * Карточка «Кабинет студента» на «Обзоре» дела (решение владельца 03.12.2026): состояние словом, что за ним стоит, и
 * одно-два действия — вместо двух разных «Доступа к порталу» в «⋯», группе под «Сведениями» и строки «Портал». Состояние
 * и действие приходят готовыми из `cabinetCardView` и `caseWorkParts` (права и состояние считает сервер); здесь только
 * разметка. Действие — клиентский блок на одном месте: пароль, показанный один раз, переживает обновление карточки.
 */
export function CaseCabinetCard({ view, action }: Readonly<{ view: CabinetCardView; action: ReactNode }>) {
  return (
    <NamedCard title={cabinetWords.title} id={CASE_CABINET_ID} testId="v3-case-cabinet"
      actions={<StatusChip label={view.word} tone={view.tone} />}>
      <div className="group/cabinet space-y-3" data-state={view.state}>
        {view.lines.length > 0 ? (
          <div className="space-y-1">
            {view.lines.map((line, index) => (
              <p key={line} className={cn("whitespace-pre-wrap break-words t-body-compact", index === 0 ? "text-fg" : "text-fg-2",
                // Блок временного пароля ниже уже называет логин (`data-shows-sign-in`): второй раз его не пишем.
                line === view.signIn && "group-has-data-shows-sign-in/cabinet:hidden")}>{line}</p>
            ))}
          </div>
        ) : null}
        {action}
      </div>
    </NamedCard>
  );
}
