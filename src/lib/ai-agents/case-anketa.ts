/**
 * get_case_anketa (миграция инструментов кураторов): база отдаёт только ключи пустых и неподтверждённых полей, без значений. Здесь к ключам
 * добавляются подписи и признак обязательности из того же каталога, что и анкета в карточке дела; обязательные идут первыми.
 * Чистый модуль без server-only: его читают обработчик MCP и тесты.
 */
import { PROFILE_FIELD_BY_KEY } from "../student-profile-fields.ts";

export type AnketaGap = Readonly<{ field: string; label: string; required: boolean }>;

function gaps(keys: unknown): readonly AnketaGap[] {
  if (!Array.isArray(keys)) return [];
  return keys
    .filter((key): key is string => typeof key === "string")
    .map((key) => {
      const field = PROFILE_FIELD_BY_KEY.get(key);
      return { field: key, label: field?.label ?? key, required: field?.required ?? false };
    })
    .sort((a, b) => Number(b.required) - Number(a.required));
}

export function attachAnketaLabels(data: unknown): unknown {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return data;
  const record = data as Readonly<Record<string, unknown>>;
  return { ...record, missing: gaps(record.missing), unconfirmed: gaps(record.unconfirmed) };
}
