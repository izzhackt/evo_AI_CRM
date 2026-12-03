import type { ReactNode } from "react";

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
      <div className="space-y-3" data-state={view.state}>
        {view.lines.length > 0 ? (
          <div className="space-y-1">
            {view.lines.map((line, index) => (
              <p key={line} className={index === 0 ? "whitespace-pre-wrap break-words t-body-compact text-fg" : "whitespace-pre-wrap break-words t-body-compact text-fg-2"}>{line}</p>
            ))}
          </div>
        ) : null}
        {action}
      </div>
    </NamedCard>
  );
}
