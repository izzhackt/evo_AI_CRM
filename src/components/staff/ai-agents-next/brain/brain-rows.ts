import { documentDay, groupVersions, plural } from "@/components/staff/ai-agent-next/ai-document-model";
import type { FolderTone } from "@/components/staff/blocks/FolderPicture";
import type { AiAgentBrain, AiBrainEntry, AiBrainKind, AiBrainReader, AiBrainSwitchState } from "@/lib/ai-agents/brain";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import { KNOWLEDGE_AREA_NAMES } from "@/lib/knowledge-library-contract";
import { countryLabel } from "@/lib/student-application-presentation";
import type { AiDocument } from "@/lib/v3/ai-agent";
import { companyFactGroupTitle, companyFactTopicTitle } from "@/lib/v3/wording";

/** Строка открытой папки: слова и куда она ведёт. Без `folder` и `href` запись открывается панелью. */
export type BrainRow = Readonly<{
  id: string;
  icon: "folder" | "page" | "file" | "fact" | "university";
  /** Цвет папки — той, в которой строка лежит. */
  tone: FolderTone;
  /** Тип файла на ярлыке: «PDF», «DOCX». */
  tag: string | null;
  title: string;
  /** Кто видит файл, сколько страниц в папке, когда обновлена страница, текст факта, город университета. */
  note: string | null;
  /** Строка под именем в панели файла: тип, объём и дата. */
  about: string | null;
  /** Папка, которую открывает строка. */
  folder: string | null;
  /** Страница CRM, которую открывает строка. */
  href: string | null;
  seen: boolean;
  /** Свой переключатель строки; у университета его нет: каталог закрывается целиком. */
  toggle: AiBrainSwitchState | null;
  document: AiDocument | null;
  hiddenFor: AiBrainEntry["hiddenFor"];
  /** Новая версия файла, пока она не готова. */
  successor: AiDocument | null;
}>;

type Forms = readonly [string, string, string];
const PAGES: Forms = ["страница", "страницы", "страниц"];
const FACTS: Forms = ["факт", "факта", "фактов"];
const FILE_TAG: Readonly<Record<string, string>> = { pdf: "PDF", docx: "DOCX", xlsx: "XLSX", csv: "CSV", image: "Скан", text: "Текст", knowledge: "Текст" };

const SECTION: Readonly<Record<BrainFolder["ref"], Readonly<{ title: string; forms: Forms }>>> = {
  files: { title: "Файлы", forms: ["файл", "файла", "файлов"] },
  knowledge: { title: "База знаний", forms: PAGES },
  facts: { title: "Факты компании", forms: FACTS },
  catalog: { title: "Университеты", forms: ["вуз", "вуза", "вузов"] },
};

const isSection = (ref: string): ref is BrainFolder["ref"] => Object.hasOwn(SECTION, ref);

/** «15 страниц», а если часть скрыта — «видит 13 из 15»; у закрытой папки — только сколько внутри: скрыто в ней всё. */
function inside(entry: AiBrainEntry, forms: Forms): string {
  const { count, hidden } = entry.inside ?? { count: 0, hidden: 0 };
  if (count === 0) return "пусто";
  return hidden > 0 && entry.visible ? `видит ${count - hidden} из ${count}` : plural(count, ...forms);
}

/** Кто видит файл: «Все агенты», «Только этот агент», «5 из 8 агентов». */
function whoSees({ hiddenFor }: AiBrainEntry, readers: readonly AiBrainReader[], agentKey: AiAgentKey): string {
  const seeing = readers.filter((reader) => !reader.closed && !hiddenFor.includes(reader.key));
  if (seeing.length === readers.length) return "Все агенты";
  if (seeing.length === 0) return "Никто";
  if (seeing.length === 1) return seeing[0]!.key === agentKey ? "Только этот агент" : `Только ${seeing[0]!.title ?? "помощник в чате"}`;
  return `${seeing.length} из ${readers.length} агентов`;
}

export type BrainFolder = Readonly<{ ref: "files" | "knowledge" | "facts" | "catalog"; title: string; note: string; seen: boolean; toggle: AiBrainSwitchState }>;

/** Папки «Мозга агента» в ряд; «Университеты» — только у агента, который умеет в них искать. */
export function brainFolders(root: AiAgentBrain, hasCatalog: boolean): readonly BrainFolder[] {
  return root.items.flatMap((entry) => {
    if (entry.kind !== "section" || !isSection(entry.ref) || (entry.ref === "catalog" && !hasCatalog)) return [];
    const { title, forms } = SECTION[entry.ref];
    return [{ ref: entry.ref, title, note: entry.visible ? inside(entry, forms) : "закрыта от агента", seen: entry.visible, toggle: { kind: "section", ref: entry.ref, visible: entry.visible, locked: entry.locked } }];
  });
}

/** К какой из папок ряда относится открытая: «knowledge:…» лежит в «Базе знаний». */
export const brainFolderOf = (folder: string): string => folder.split(/[.:]/u)[0] ?? folder;

function rowOf(entry: AiBrainEntry, successor: AiDocument | null, readers: readonly AiBrainReader[], agentKey: AiAgentKey): BrainRow {
  const base = {
    id: `${entry.kind}:${entry.id}`, tone: entry.kind === "fact" ? "facts" as const : "knowledge" as const, tag: null, note: null, about: null, folder: null, href: null, seen: entry.visible, document: entry.document, hiddenFor: entry.hiddenFor, successor,
    toggle: entry.kind === "institution" ? null : { kind: entry.kind as AiBrainKind, ref: entry.ref, visible: entry.visible, locked: entry.locked },
  };
  if (entry.document) {
    const { title, kind, pageCount, updatedAt } = entry.document;
    const tag = FILE_TAG[kind] ?? "Файл";
    return { ...base, icon: "file", tag, title, note: whoSees(entry, readers, agentKey), about: [tag, pageCount ? plural(pageCount, ...PAGES) : null, `обновлён ${documentDay(updatedAt)}`].filter(Boolean).join(" · ") };
  }
  if (entry.kind === "institution") {
    return { ...base, icon: "university", title: entry.title ?? "Университет", note: [entry.city, entry.country ? countryLabel(entry.country) : null].filter(Boolean).join(", ") || null, href: `/universities/${entry.ref}` };
  }
  if (entry.kind === "section") {
    return { ...base, icon: "folder", title: entry.ref === "knowledge.clients" ? KNOWLEDGE_AREA_NAMES.clients : KNOWLEDGE_AREA_NAMES.internal, note: inside(entry, PAGES), folder: entry.ref };
  }
  if (entry.kind === "node") {
    return entry.inside
      ? { ...base, icon: "folder", title: entry.title ?? "Папка", note: inside(entry, PAGES), folder: `knowledge:${entry.ref}` }
      : { ...base, icon: "page", title: entry.title ?? "Страница", note: entry.updatedAt ? `обновлена ${documentDay(entry.updatedAt)}` : null, href: `/knowledge?item=${entry.ref}` };
  }
  return entry.inside
    ? { ...base, icon: "folder", title: companyFactGroupTitle(entry.ref), note: inside(entry, FACTS), folder: `facts.${entry.ref}` }
    : { ...base, icon: "fact", title: companyFactTopicTitle(entry.ref), note: entry.statement };
}

/** Строки открытой папки; новая версия файла, пока не готова, отдельной строкой не идёт. */
export function brainRows(brain: AiAgentBrain, agentKey: AiAgentKey): readonly BrainRow[] {
  const { rows, successors } = groupVersions(brain.items.flatMap((entry) => entry.document ?? []));
  const shown = new Set(rows.map((document) => document.id));
  return brain.items.flatMap((entry) => (entry.document && !shown.has(entry.document.id) ? [] : [rowOf(entry, entry.document ? successors.get(entry.document.id) ?? null : null, brain.readers, agentKey)]));
}

/** Поиск — где строк много и папок среди них нет: он не заходит внутрь папок, и «ничего не найдено» рядом с ними было бы неправдой. */
export const brainSearchable = (rows: readonly BrainRow[]): boolean => rows.length > 10 && rows.every((row) => row.folder === null);

/** Имя открытой папки. */
export function brainTitle(folder: string, crumbs: readonly BrainCrumb[]): string {
  const section = brainFolderOf(folder);
  return crumbs.at(-1)?.label ?? (isSection(section) ? SECTION[section].title : "Папка");
}

export type BrainCrumb = Readonly<{ key: string; label: string; folder: string | null }>;

/** Путь внутри «Базы знаний» и «Фактов»; у самих папок ряда пути нет — открытая отмечена в ряду. */
export function brainCrumbs(brain: AiAgentBrain): readonly BrainCrumb[] {
  const { folder, area, path } = brain;
  const section = brainFolderOf(folder);
  if (folder === section) return [];
  const steps: Array<Readonly<{ label: string; folder: string }>> = [{ label: isSection(section) ? SECTION[section].title : "Папка", folder: section }];
  if (section === "knowledge" && area) steps.push({ label: KNOWLEDGE_AREA_NAMES[area], folder: `knowledge.${area}` });
  for (const step of path) steps.push({ label: step.title, folder: `knowledge:${step.ref}` });
  if (section === "facts") steps.push({ label: companyFactGroupTitle(folder.slice("facts.".length)), folder });
  return steps.map((step, index) => ({ key: step.folder, label: step.label, folder: index < steps.length - 1 ? step.folder : null }));
}
