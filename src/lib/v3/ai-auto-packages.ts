/**
 * «Разрешён для автоответа» у общего пакета быстрых ответов (план §4.2 п. 5): отметку ставит только администратор, она
 * привязана к содержимому пакета — любая правка снимает разрешение. Читает и проверяет всё база (миграция ночных пакетов).
 */
export type AiAutoPackageState = "off" | "allowed" | "changed";
/** `version` — отпечаток содержимого, которое видел администратор: им же он разрешает. */
export type AiAutoPackage = Readonly<{ state: AiAutoPackageState; problem: string | null; version: string | null }>;
export type AiAutoPackages = Readonly<{ canManage: boolean; items: Readonly<Record<string, AiAutoPackage>> }>;

const STATES: readonly AiAutoPackageState[] = ["off", "allowed", "changed"];
const VERSION = /^[0-9a-f]{64}$/u;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `ai_agent_auto_packages_v1`: лишние ключи не мешают, пакет без id или с незнакомым состоянием пропускается. */
export function parseAiAutoPackages(value: unknown): AiAutoPackages | null {
  if (!record(value) || typeof value.canManage !== "boolean" || !Array.isArray(value.items)) return null;
  const items: Record<string, AiAutoPackage> = {};
  for (const item of value.items) {
    if (!record(item) || typeof item.id !== "string" || !STATES.includes(item.state as AiAutoPackageState)) continue;
    items[item.id] = { state: item.state as AiAutoPackageState, problem: typeof item.problem === "string" ? item.problem : null,
      version: typeof item.version === "string" && VERSION.test(item.version) ? item.version : null };
  }
  return { canManage: value.canManage, items };
}

/** Почему пакет нельзя отправлять ночью (`ai_autosend_package_problem`): слова вместо кода. */
export const AI_AUTO_PACKAGE_PROBLEMS: Readonly<Record<string, string>> = Object.freeze({
  empty: "В пакете нет ни текста, ни файлов",
  file_not_ready: "Файл ещё не проверен",
  file_unsupported: "Есть файл, который нельзя отправить: больше 30 МБ или другой тип",
  text_too_long: "Текст длиннее 1000 символов",
  text_link: "В тексте есть ссылка",
  text_marker: "В тексте есть пометка вида [1]",
  text_stop_word: "В тексте есть слово, которое нельзя отправлять без сотрудника",
  file_name: "В названии файла есть ссылка, пометка или слово, которое нельзя отправлять без сотрудника",
});

export function aiAutoPackageProblem(code: string | null): string | null {
  return code === null ? null : AI_AUTO_PACKAGE_PROBLEMS[code] ?? "Пакет сейчас нельзя отправлять ночью";
}

/** Строка «Ночной автоответ» в окне пакета: что сейчас и какая кнопка. */
export function aiAutoPackageLine(item: AiAutoPackage): Readonly<{
  text: string;
  problem: boolean;
  action: Readonly<{ label: string; allow: boolean }>;
}> {
  const problem = aiAutoPackageProblem(item.problem);
  if (item.state === "allowed") {
    return { text: problem ? `Разрешён, но не отправится. ${problem}` : "Разрешён", problem: problem !== null,
      action: { label: "Запретить", allow: false } };
  }
  if (item.state === "changed") {
    return { text: problem ?? "Пакет изменён после разрешения", problem: true, action: { label: "Разрешить снова", allow: true } };
  }
  return { text: problem ?? "Не прикладывается", problem: false, action: { label: "Разрешить", allow: true } };
}
