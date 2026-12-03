import type { AiAgentKey, AiAgentListItem } from "@/lib/ai-agents/contract";
import { AI_AGENTS_HUB_HREF, aiAgentHref, aiAgentIsRunnable, aiAgentStateChip, lowerFirst } from "@/lib/v3/ai-agents-view";

import {
  hubAgentUsable, hubGlyph, hubHasRules, hubModel, lastRunTrouble, rowWords, type HubGlyph, type HubInput, type HubSign, type HubStatus,
} from "./hub-model";
import { hubShortTitle, type HubWaiting } from "./hub-wait";

export { hubShortTitle };

/**
 * Модель старта хаба C «Старт как ChatGPT» (выбор владельца 29.11.2026): плитки агентов роли над полем поручения, строка
 * поля у выбранного агента и «N ждут решения». Чистые функции, без React; слова — из словарей раздела и модели строк хаба.
 */
export const HUB_ALL_HREF = `${AI_AGENTS_HUB_HREF}?view=all`;
/** «Работа агентов за 7 дней» — числа недели на своей странице (решение Айвара 29.11.2026), а не строкой над стартом. */
export const HUB_WEEK_HREF = `${AI_AGENTS_HUB_HREF}?view=week`;

/**
 * Плитка агента: кому поручить. Только агенты роли с правилами (список уже отфильтрован сервером). Порядок постоянный, как на
 * холсте: продажи, аналитика, кураторы (внутри — каталог); плитки не переезжают от числа ждущих решения.
 */
export type HubPick = Readonly<{
  key: AiAgentKey;
  title: string;
  /** Имя под плиткой на телефоне: «Продажи», «Директор», «Китай». */
  short: string;
  glyph: HubGlyph;
  /**
   * Слово состояния, когда оно что-то меняет: работает, ошибка, внимание, выключен, не готов. Есть в модели, намеренно не
   * рисуется: слов под плитками нет (решение Айвара 29.11.2026), из него — знак `sign`.
   */
  status: HubStatus | null;
  /** Знак в углу плитки — только когда он важен: «!» — беда, точка — работает; готовому и выключенному — нет. */
  sign: HubSign | null;
  /** Состояние словами для имени плитки и подсказки: «последний запуск не удался», «работает», «выключен»; нечего сказать — null. */
  state: string | null;
  /** Пишет клиентам сам: «Авто» в поле поручения. */
  auto: boolean;
  /** Строка поля: что с последним запуском или почему агент сейчас не берёт поручение; «Посмотреть» ведёт туда, где видно. */
  note: Readonly<{ words: string; href: string; target: string }> | null;
  /** Сам агент берёт поручение: включён и синхронизирован; Директору — только администратор. Нет — плитка серая, пунктиром. */
  usable: boolean;
  /** Берёт поручение: к этому ещё ключ Claude задан. */
  ready: boolean;
}>;

export type HubStart = Readonly<{
  picks: readonly HubPick[];
  /** «+» агентов без правил — только администратору вне просмотра роли (`href` у модели строк есть только у него). */
  rules: Readonly<{ label: string; count: number; href: string }> | null;
  waiting: HubWaiting | null;
}>;

const GROUP_ORDER: Readonly<Record<string, number>> = { sales: 0, analytics: 1, curators: 2 };
/** Постоянный порядок агентов: продажи, аналитика, кураторы (внутри — каталог). */
export const hubByPlace = (a: AiAgentListItem, b: AiAgentListItem) => (GROUP_ORDER[a.groupKey] ?? 3) - (GROUP_ORDER[b.groupKey] ?? 3) || a.sortOrder - b.sortOrder;

/** Знак плитки по слову состояния: «!» у красного и жёлтого (ошибка, внимание, лимит), точка у «Работает». */
function hubSign(status: HubStatus | null): HubSign | null {
  if (status?.tone === "working") return "working";
  return status?.tone === "danger" || status?.tone === "warn" ? "problem" : null;
}

/** Почему агент сейчас не берёт поручение: выключен, не синхронизирован; Директору — только администратор. */
function whyNot(agent: AiAgentListItem): string {
  if (!agent.enabled) return "Агент выключен";
  if (!aiAgentIsRunnable(agent.sync)) return aiAgentStateChip({ enabled: true, hasInstructions: true, syncStatus: agent.sync.status, needsSync: false }).label;
  return "Поручает только администратор";
}

/**
 * Состояние плитки словами (имя кнопки и подсказка) — то же, что говорит знак: работает; выключен или почему не готов; чем плох
 * последний запуск; иначе — почему поручение не возьмёт. Готовому сказать нечего.
 */
function stateWords(agent: AiAgentListItem, status: HubStatus | null, usable: boolean): string | null {
  if (status?.tone === "working") return "работает";
  if (!agent.enabled) return "выключен";
  if (!aiAgentIsRunnable(agent.sync)) return lowerFirst(whyNot(agent));
  const trouble = hubSign(status) === "problem" ? lastRunTrouble(agent.stats.lastRunStatus) : null;
  if (trouble) return `последний запуск ${trouble}`;
  return usable ? null : lowerFirst(whyNot(agent));
}

/** Состояние «не синхронизирован» словами для плитки: «не синхронизирован с Claude: Claude отклонил ключ API». */
function unsyncedWords(input: HubInput, key: AiAgentKey): string | null {
  const unsynced = input.unsynced?.[key];
  if (!unsynced) return null;
  return `не синхронизирован с Claude${unsynced.reason ? `: ${unsynced.reason}` : ""}`;
}

function pickOf(agent: AiAgentListItem, input: HubInput): HubPick {
  const { list, running, runtimeConfigured } = input;
  const unsynced = unsyncedWords(input, agent.key);
  const words = rowWords(agent, list.now, running);
  const usable = hubAgentUsable(agent, list.isAdmin);
  const status = words.status && (words.status.tone !== "neutral" || !agent.enabled || !aiAgentIsRunnable(agent.sync)) ? words.status : null;
  const problem = usable && (words.status?.tone === "danger" || words.status?.tone === "warn");
  return {
    key: agent.key,
    title: agent.title,
    short: hubShortTitle(agent),
    glyph: hubGlyph(agent),
    status,
    // Не синхронизирован — тоже «!», если другого знака нет: что он значит, сказано в имени и подсказке плитки.
    sign: hubSign(status) ?? (unsynced ? "problem" : null),
    state: stateWords(agent, status, usable) ?? unsynced,
    auto: agent.autoSend && agent.enabled,
    note: !usable
      ? { words: whyNot(agent), href: aiAgentHref(agent.key, { tab: "overview" }), target: `агента: ${agent.title}` }
      : problem
        ? { words: words.line, href: aiAgentHref(agent.key, { tab: "runs" }), target: `${agent.stats.lastRunStatus === "failed" ? "ошибку" : "запуск"}: ${agent.title}` }
        : null,
    usable,
    ready: runtimeConfigured && usable,
  };
}

export function hubStart(input: HubInput): HubStart {
  const model = hubModel(input);
  const picks = input.list.agents
    .filter((agent) => hubHasRules(agent, input.hasDefault))
    .sort(hubByPlace)
    .map((agent) => pickOf(agent, input));
  const href = model.rules?.href;
  return { picks, rules: model.rules && href ? { ...model.rules, href } : null, waiting: model.waiting };
}
