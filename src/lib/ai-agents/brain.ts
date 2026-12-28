/**
 * «Мозг агента» (слова заказчика 27.12.2026, миграция 490): всё, что агент знает, — папками, и администратор решает, что из этого
 * агент видит. Чистый модуль без React, сервера и ввода-вывода: имена RPC, адрес папки, проверка записи и терпимый разбор ответа.
 * Слова для людей живут в `components/staff/ai-agents-next/brain/brain-rows.ts` и `lib/v3/wording.ts`, здесь только коды.
 *
 * Импорты внутри src/lib — относительные с `.ts`: тесты идут через `node --experimental-strip-types`.
 */
import { normalizeAiDocument, type AiDocument } from "../v3/ai-agent.ts";
import { isAiAgentKey, type AiAgentKey } from "./contract.ts";

export const AI_AGENT_BRAIN_RPC = { read: "ai_agent_brain_v1", set: "ai_agent_brain_set_v1", upload: "ai_agent_brain_upload_v1" } as const;

/** «Помощник в чате ОП» — не агент каталога, но файлы читает те же: его можно включить и выключить в «Кто видит». */
export const AI_BRAIN_ASSISTANT = "assistant";
export type AiBrainReaderKey = AiAgentKey | typeof AI_BRAIN_ASSISTANT;
export const isAiBrainReaderKey = (value: unknown): value is AiBrainReaderKey => value === AI_BRAIN_ASSISTANT || isAiAgentKey(value);

export const AI_BRAIN_KINDS = ["section", "document", "node", "fact"] as const;
export type AiBrainKind = (typeof AI_BRAIN_KINDS)[number];
const isKind = (value: unknown): value is AiBrainKind => (AI_BRAIN_KINDS as readonly unknown[]).includes(value);

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp(`^${ID}$`, "u");
const FOLDER = new RegExp(`^(?:files|knowledge(?:\\.internal|\\.clients|:${ID})?|facts(?:\\.[a-z0-9]+)?|catalog)$`, "u");
const REF: Readonly<Record<AiBrainKind, RegExp>> = {
  section: /^(?:files|knowledge(?:\.internal|\.clients)?|facts|catalog)$/u,
  document: UUID,
  node: UUID,
  fact: /^[a-z0-9]+(?:\.[a-z0-9_-]+)*$/u,
};

/** Папка, открытая без `&folder=` в адресе. */
export const AI_BRAIN_FOLDER = "files";
/** Адрес папки (`&folder=`). */
export const isAiBrainFolder = (value: unknown): value is string => typeof value === "string" && FOLDER.test(value);

/** Переключатель «агент видит»: что переключать, положение и закрыта ли папка выше (тогда по одному не переключить). */
export type AiBrainSwitchState = Readonly<{ kind: AiBrainKind; ref: string; visible: boolean; locked: boolean }>;
export type AiBrainEntry = Readonly<{
  /** Своё имя строки: у одной темы бывают два факта, клиентский и внутренний. */
  id: string;
  /** Университет каталога (`institution`) отдельно не закрывается: только весь каталог. */
  kind: AiBrainKind | "institution";
  /** Что переключать: раздел, файл, папка или страница «Базы знаний», группа или тема фактов. */
  ref: string;
  visible: boolean;
  locked: boolean;
  /** Сколько внутри и сколько из этого агент не видит; null — строка не папка. */
  inside: Readonly<{ count: number; hidden: number }> | null;
  title: string | null;
  updatedAt: string | null;
  statement: string | null;
  country: string | null;
  city: string | null;
  document: AiDocument | null;
  hiddenFor: readonly AiBrainReaderKey[];
}>;
export type AiBrainReader = Readonly<{ key: AiBrainReaderKey; title: string | null; /** У него закрыты все файлы. */ closed: boolean }>;
export type AiAgentBrain = Readonly<{
  /** Открытая папка; у списка самих папок — пустая строка. */
  folder: string;
  area: "internal" | "clients" | null;
  /** Папки «Базы знаний» от раздела до открытой. */
  path: readonly Readonly<{ ref: string; title: string }>[];
  /** Переключатель открытой папки целиком; у списка самих папок его нет. */
  self: AiBrainSwitchState | null;
  /** Записей больше, чем прислано. */
  truncated: boolean;
  readers: readonly AiBrainReader[];
  items: readonly AiBrainEntry[];
}>;

type Row = Readonly<Record<string, unknown>>;
const isRow = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const rows = (value: unknown): readonly Row[] => (Array.isArray(value) ? value.filter(isRow) : []);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const amount = (value: unknown): number => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0);
const bad = (): never => { throw new Error("ai_agent_brain_invalid"); };

function parseEntry(raw: Row): AiBrainEntry | null {
  // Незнакомый вид строки (новая база, старый экран) пропускается, а не роняет папку.
  const kind = raw.kind === "institution" ? raw.kind : isKind(raw.kind) ? raw.kind : null;
  if (kind === null) return null;
  if (typeof raw.ref !== "string" || !(kind === "institution" ? UUID : REF[kind]).test(raw.ref) || typeof raw.visible !== "boolean") return bad();
  return {
    id: text(raw.id) ?? raw.ref, kind, ref: raw.ref, visible: raw.visible, locked: raw.locked === true,
    inside: typeof raw.count === "number" ? { count: amount(raw.count), hidden: amount(raw.hidden) } : null,
    title: text(raw.title), updatedAt: text(raw.updatedAt), statement: text(raw.statement), country: text(raw.country), city: text(raw.city),
    document: kind === "document" ? normalizeAiDocument(raw.document) : null,
    hiddenFor: Array.isArray(raw.hiddenFor) ? raw.hiddenFor.filter(isAiBrainReaderKey) : [],
  };
}

function parseSelf(raw: unknown): AiBrainSwitchState | null {
  if (raw === undefined || raw === null) return null;
  if (!isRow(raw) || !isKind(raw.kind) || typeof raw.ref !== "string" || !REF[raw.kind].test(raw.ref) || typeof raw.visible !== "boolean") return bad();
  return { kind: raw.kind, ref: raw.ref, visible: raw.visible, locked: raw.locked === true };
}

/** Ответ `ai_agent_brain_v1`: лишние ключи и незнакомые строки пропускаются, кривая форма — исключение («не удалось загрузить»). */
export function parseAiAgentBrain(value: unknown): AiAgentBrain {
  if (!isRow(value) || typeof value.folder !== "string" || !Array.isArray(value.items)) return bad();
  return {
    folder: value.folder,
    area: value.area === "internal" || value.area === "clients" ? value.area : null,
    path: rows(value.path).flatMap((step) => (typeof step.ref === "string" && UUID.test(step.ref) ? [{ ref: step.ref, title: text(step.title) ?? "Папка" }] : [])),
    self: parseSelf(value.self),
    truncated: value.truncated === true,
    readers: rows(value.readers).flatMap((reader) => (isAiBrainReaderKey(reader.key) ? [{ key: reader.key, title: text(reader.title), closed: reader.closed === true }] : [])),
    items: rows(value.items).flatMap((item) => parseEntry(item) ?? []),
  };
}

export type AiBrainChange = Readonly<{ key: AiBrainReaderKey; kind: AiBrainKind; ref: string; visible: boolean }>;

/** Строгая проверка записи: у помощника переключаются только файлы. Кривое поле — null. */
export function parseAiBrainChange(input: Readonly<{ key: unknown; kind: unknown; ref: unknown; visible: unknown }>): AiBrainChange | null {
  const { key, kind, ref, visible } = input;
  if (!isAiBrainReaderKey(key) || !isKind(kind) || typeof ref !== "string" || ref.length > 160 || !REF[kind].test(ref)) return null;
  if (visible !== "true" && visible !== "false") return null;
  if (key === AI_BRAIN_ASSISTANT && kind !== "document") return null;
  return { key, kind, ref, visible: visible === "true" };
}
