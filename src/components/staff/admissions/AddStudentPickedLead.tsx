import { useId } from "react";

import { fieldLabelCls } from "@/components/ui";
import type { AdmissionsLeadPick } from "@/lib/admissions-from-lead-contract";
import { PLATFORM_APPLICATION_COUNTRIES } from "@/lib/platform-application-contract";
import { country as countryLabel } from "@/lib/v3/wording";

import type { AddStudentCuratorChoice } from "./AddStudentDrawer";
import { FIELD_CLS, TEXT_ACTION } from "./AddStudentFields";
import { leadMeta } from "./AddStudentLeadResults";

/**
 * Выбранный лид «Из лидов»: кто это (имя и строка данных лида) и два решения сотрудника — страна дела (по
 * направлению лида, если это одна страна) и куратор по правилу «Новый студент» (281): себе, из списка или без
 * куратора — тогда дело ждёт назначения в «Ждут куратора».
 */
export function AddStudentPickedLead({ lead, curator, country, onCountry, curatorId, onCurator, disabled, onBack }: Readonly<{
  lead: AdmissionsLeadPick;
  curator: AddStudentCuratorChoice;
  country: string;
  onCountry: (value: string) => void;
  curatorId: string;
  onCurator: (value: string) => void;
  disabled: boolean;
  onBack: () => void;
}>) {
  const countryId = useId();
  const curatorFieldId = useId();
  return (
    <div className="space-y-4 rounded-card border border-border bg-surface px-4 pb-5 pt-4 sm:px-5" data-testid="v3-add-student-picked-lead">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="t-item text-fg">{lead.name}</p>
          <p className="t-meta text-fg-2">{leadMeta(lead)}</p>
        </div>
        <button type="button" onClick={onBack} disabled={disabled} className={`${TEXT_ACTION} shrink-0`}>Другой лид</button>
      </div>
      <fieldset disabled={disabled} className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-4 sm:gap-x-4">
        <legend className="sr-only">Дело</legend>
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <label htmlFor={countryId} className={fieldLabelCls}>Страна<span aria-hidden="true"> *</span></label>
          <select id={countryId} required value={country} onChange={(event) => onCountry(event.target.value)} className={FIELD_CLS}>
            <option value="">Не выбрано</option>
            {PLATFORM_APPLICATION_COUNTRIES.map((code) => <option key={code} value={code}>{countryLabel(code) ?? code}</option>)}
          </select>
        </div>
        {curator.kind === "self" ? (
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <span className={fieldLabelCls}>Куратор</span>
            <p className="flex min-h-11 items-center t-body text-fg">Вы</p>
          </div>
        ) : (
          <div className="col-span-2 min-w-0">
            <label htmlFor={curatorFieldId} className={fieldLabelCls}>Куратор</label>
            <select id={curatorFieldId} value={curatorId} onChange={(event) => onCurator(event.target.value)} className={FIELD_CLS}>
              {curator.withoutCurator ? <option value="">Без куратора: ждёт назначения</option>
                : curator.options.length === 0 ? <option value="">Нет кураторов, которых вы можете назначить</option> : null}
              {curator.options.map((option) => <option key={option.membershipId} value={option.membershipId}>{option.displayName}</option>)}
            </select>
          </div>
        )}
      </fieldset>
    </div>
  );
}
