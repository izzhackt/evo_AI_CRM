import type { AiDocumentRequestIds } from "@/components/staff/ai-agent-next/ai-agent-next-types";
import type { AgentBodyProps, TabRead } from "@/components/staff/ai-agents/AgentBody";
import type { AutopilotView } from "@/lib/ai-agents/autopilot";
import type { AiAgentBrain } from "@/lib/ai-agents/brain";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import type { AiAgentsPower } from "@/lib/ai-agents/power";

import type { NextChatData } from "./chat-model";
import type { HubElsewhere } from "./hub-wait";

/**
 * Тексты агентов по умолчанию (`@/content/ai-agents`) на сервере: ленивый вход «Нового вида» — клиентский модуль, и всё, что он
 * импортирует, уходит в файл для браузера (каталог текстов — 130 КБ, это публичный `/_next/static`). Поэтому страница (сервер)
 * сама читает каталог и отдаёт только нужное вкладке, как `AgentBody` прежнего вида; этот файл — только типы, каталога в нём нет.
 */
export type NextAgentDefaults = Readonly<{
  /** У агента есть инструкция по умолчанию. */
  hasInstructions: boolean;
  /** Стандартные правила агента (без общих запретов) — только на вкладке «Правила агента». */
  instructions?: string;
  /** Общие запреты, которые код добавляет к любым правилам, — там же. */
  prohibitions?: string;
  /** Заготовка поля (общие правила EVO) — там же и только у агента, для которого стандартного промпта ещё нет. */
  starter?: string;
  /** Поручение по расписанию по умолчанию — только на «Настройках»; null — расписания нет. */
  schedulePrompt?: string | null;
}>;

/**
 * Свойства страницы агента в «Новом виде»: те же, что у `AgentBody`, плюс то, что она берёт из каталога текстов, и — только у
 * «Чата» — агенты роли для переключателя и черновики своих разговоров, у «На одобрение» — у каких ещё агентов роли ждут решения.
 * `power` — общий выключатель агентов: при выключенных экран не обещает отправку без одобрения.
 */
export type NextAgentPageProps = AgentBodyProps & Readonly<{ defaults: NextAgentDefaults; chat?: NextChatData; elsewhere?: readonly HubElsewhere[]; brain?: NextBrain; power?: AiAgentsPower | null; autopilot?: TabRead<AutopilotView> | null; autopilotList?: "next" | "log" | null }>;

/** «Мозг агента» на «Настройках» — только администратору вне просмотра роли; у остальных его нет вовсе. */
export type NextBrain = Readonly<{
  /** Ряд папок: сколько в каждой и закрыта ли она. */
  root: TabRead<AiAgentBrain>;
  /** Что лежит в открытой папке. */
  read: TabRead<AiAgentBrain>;
  folder: string;
  /** Агент умеет искать в каталоге университетов (список его инструментов читает сервер). */
  hasCatalog: boolean;
  /** Обработка файлов подключена к CRM. */
  featureOn: boolean;
  requestIds: AiDocumentRequestIds;
}>;

/**
 * Хаб: у какого агента есть инструкция по умолчанию (по ключу). Только у агентов, которых роль видит: про остальных браузеру
 * не говорят ничего (`nextAgentsHasDefault(keys)`). Тексты на клиент не идут.
 */
export type NextAgentsHasDefault = Readonly<Partial<Record<AiAgentKey, boolean>>>;
