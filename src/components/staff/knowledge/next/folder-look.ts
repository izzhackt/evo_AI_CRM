import {
  ArchiveIcon, BookAIcon, BookOpenIcon, Building2Icon, ClipboardCheckIcon, CogIcon, ContactIcon, FileCheck2Icon, FileSignatureIcon, GlobeIcon, GraduationCapIcon,
  InboxIcon, LandmarkIcon, LayersIcon, LayoutDashboardIcon, LayoutTemplateIcon, ListChecksIcon, LockIcon, MegaphoneIcon, MessageCircleQuestionIcon, PalmtreeIcon,
  PhoneIcon, SparklesIcon, StampIcon, UsersIcon, WalletIcon, type LucideIcon,
} from "lucide-react";

import type { FolderTone } from "@/components/staff/blocks/FolderPicture";
import type { KnowledgeArea, KnowledgeItem } from "@/lib/knowledge-library-contract";

export type FolderLook = Readonly<{ tone: FolderTone; sign?: LucideIcon }>;
type Folder = Pick<KnowledgeItem, "id" | "title" | "area" | "parent_id">;

/** Начало слова в названии папки → знак и тон. Только рисунок: ни данные, ни права от него не зависят; незнакомое название — папка без знака. */
const BY_WORD: readonly (readonly [string, LucideIcon, FolderTone])[] = [
  ["архив", ArchiveIcon, "grey"], ["служебн|систем", CogIcon, "grey"],
  ["китай|универ|вуз", GraduationCapIcon, "blue"], ["малайз", PalmtreeIcon, "green"], ["турци|оаэ|эмират", Building2Icon, "orange"],
  ["европ|герман|польш|чехи|итал|франц|австри", LandmarkIcon, "violet"], ["стран|поступлен", GlobeIcon, "violet"],
  ["виза|визы|визов", StampIcon, "teal"], ["документ", FileCheck2Icon, "pink"], ["продаж", PhoneIcon, "brick"], ["курс", BookOpenIcon, "orange"],
  ["оплат|финанс", WalletIcon, "green"], ["договор", FileSignatureIcon, "green"], ["вопрос|ответ", MessageCircleQuestionIcon, "blue"],
  ["нович|обучени", SparklesIcon, "violet"], ["входящ", InboxIcon, "orange"], ["знани", BookOpenIcon, "violet"], ["команд|сотрудник", UsersIcon, "pink"],
  ["компани", Building2Icon, "teal"], ["панел", LayoutDashboardIcon, "blue"], ["проверк", ClipboardCheckIcon, "brick"],
  ["процесс|инструкц|регламент", ListChecksIcon, "green"], ["словар", BookAIcon, "orange"], ["шаблон", LayoutTemplateIcon, "teal"], ["маркетинг|реклам", MegaphoneIcon, "pink"],
];
const RULES = BY_WORD.map(([words, sign, tone]) => ({ word: new RegExp(`(?:^|[^а-яёa-z])(?:${words})`, "u"), sign, tone }));
const TONES: readonly FolderTone[] = ["blue", "green", "orange", "violet", "teal", "pink", "brick"];

/** Разделы базы, кроме внутренней: её папки и есть главная страница. */
export const AREA_LOOK: Readonly<Record<Exclude<KnowledgeArea, "internal">, FolderLook>> = {
  clients: { tone: "blue", sign: ContactIcon }, raw: { tone: "grey", sign: LayersIcon }, secrets: { tone: "grey", sign: LockIcon },
};

const known = (title: string) => RULES.find(({ word }) => word.test(title.toLowerCase()));

/** Самая верхняя папка над этой: её тон носит всё, что внутри. */
function topOf(folder: Folder, byId: ReadonlyMap<string, Folder>): Folder {
  const seen = new Set([folder.id]);
  let top = folder;
  for (let up = byId.get(folder.parent_id ?? ""); up && !seen.has(up.id); up = byId.get(up.parent_id ?? "")) { seen.add(up.id); top = up; }
  return top;
}

/** Облик папки: знак — по её названию, тон — верхней папки (незнакомой — по её id: переименование и порядок папку не перекрашивают). */
export function folderLook(folder: Folder, byId: ReadonlyMap<string, Folder>): FolderLook {
  const sign = known(folder.title)?.sign;
  if (folder.area === "raw" || folder.area === "secrets") return { tone: "grey", sign };
  const top = topOf(folder, byId);
  return { tone: known(top.title)?.tone ?? TONES[[...top.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TONES.length]!, sign };
}
