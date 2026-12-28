"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { XIcon } from "lucide-react";

import type { ChatAgentOption } from "@/components/staff/ai-agents-next/chat-model";
import type { HubGlyph } from "@/components/staff/ai-agents-next/hub-model";
import { NextChatHeader } from "@/components/staff/ai-agents-next/NextChatHeader";
import { NextChatSidebar } from "@/components/staff/ai-agents-next/NextChatSidebar";
import { hasFinePointer } from "@/components/staff/ai-agents-next/pointer";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { AiAgentDraftRow, AiAgentKey, AiAgentRunRow } from "@/lib/ai-agents/contract";
import {
  AI_AGENT_CONVERSATIONS_MAX,
  aiAgentConsoleRestore,
  aiAgentHref,
  conversationPatch,
  conversationPatchChanged,
  conversationPrompt,
  mergeConversations,
  type AiAgentConversationPatch,
  type AiAgentConversationRow,
} from "@/lib/v3/ai-agents-view";

import { Console } from "./Console";

/** Адрес вкладки обновляется без перехода: Next связывает `history.replaceState` с `useSearchParams`, страница не перерисовывается сервером. */
function replaceUrl(href: string) {
  try {
    window.history.replaceState(null, "", href);
  } catch {
    /* адрес — удобство (обновление страницы восстановит разговор): чат работает и без него */
  }
}

type Opened = Readonly<{
  /** Ключ `Console`: растёт только по явному выбору разговора или «Новому чату». */
  n: number;
  runId: string | null;
  authority: boolean;
  run: AiAgentConversationRow | null;
  focus: boolean;
}>;

const NO_AGENTS: readonly ChatAgentOption[] = [];
const NO_DRAFTS: readonly AiAgentDraftRow[] = [];
const CHAT_GLYPH: HubGlyph = { kind: "chat" };

/**
 * Чат с агентом на весь экран (решение владельца 27.11.2026, холст «Чат C v2» 28.11.2026, как у ChatGPT): слева панель на
 * цвете стола — «← ИИ-агенты», агент и его меню, «Новый чат», свои разговоры по дням; справа белое окно с фоном Эви — шапка
 * с названием разговора и «⋯», плашки того, что требует внимания, лента и поле. На телефоне панель уходит в лист за «≡».
 *
 * Здесь живёт то, что нельзя терять при перерисовке страницы сервером
 * (`revalidatePath` после действий): какой разговор открыт и ключ `Console`.
 * Ключ меняется только по явному выбору строки или «Новому чату» — ни
 * адрес, ни свойства от сервера его не трогают (#1293: идущий разговор не
 * должен сбрасываться). Адрес обновляется на месте через `replaceState`, без
 * записей в истории: «Назад» уходит из вкладки, а не листает выбор. Строки
 * сервера дополняются тем, что известно только вкладке: начатым в ней
 * разговором (сразу «Идёт») и свежей строкой запуска из опроса.
 */
export function CommandWorkspace({
  agentKey, agentTitle, autoSend, canRun, blockedNote, noteAbove = false, canDirect, canMakeTasks, now, conversations, resume, starters, nextStep,
  glyph = CHAT_GLYPH, roleLine = "", agents = NO_AGENTS, drafts = NO_DRAFTS, canDecideDrafts = false, alerts = null, onDraftsChanged,
}: Readonly<{
  agentKey: AiAgentKey;
  agentTitle: string;
  autoSend: boolean;
  canRun: boolean;
  blockedNote: string | null;
  /** Та же причина уже сказана плашкой над лентой: в пустом чате она не повторяется. */
  noteAbove?: boolean;
  canDirect: boolean;
  canMakeTasks: boolean;
  now: string;
  /** Собственные `command`-запуски сотрудника этому агенту, новые выше. */
  conversations: readonly AiAgentConversationRow[];
  /** Разговор, который вкладка открывает сама (`?run=` или последний за 12 часов); читается один раз, при открытии. */
  resume: Readonly<{ runId: string | null; sendAuthority: boolean; run?: AiAgentConversationRow | null }>;
  starters: readonly string[];
  /** Действие первого несделанного шага запуска агента (запертый чат); null — шагов нет. */
  nextStep: ReactNode;
  glyph?: HubGlyph;
  /** Одно предложение о том, что агент делает (пустой чат). */
  roleLine?: string;
  /** Агенты сотрудника для переключателя (`readAiAgents`); один — меню нет. */
  agents?: readonly ChatAgentOption[];
  /** Черновики своих разговоров: в ленте — у ответа агента. */
  drafts?: readonly AiAgentDraftRow[];
  canDecideDrafts?: boolean;
  /** Плашки того, что требует внимания (ключ Claude, синхронизация, просмотр роли): над лентой. */
  alerts?: ReactNode;
  onDraftsChanged?: () => void;
}>) {
  const [opened, setOpened] = useState<Opened>(() => ({
    n: 0,
    runId: canRun ? resume.runId : null,
    authority: resume.sendAuthority,
    run: canRun && resume.runId ? resume.run ?? null : null,
    // Пустой чат, куда можно писать, открывается с курсором в поле, если есть мышь или тачпад (на телефоне фокус открыл бы клавиатуру).
    focus: canRun && resume.runId === null && hasFinePointer(),
  }));
  // Выделенная строка списка: открытый разговор, а разговор, начатый в этой вкладке, получает номер без смены ключа.
  const [activeId, setActiveId] = useState<string | null>(opened.runId);
  const [local, setLocal] = useState<Readonly<Record<string, AiAgentConversationRow>>>({});
  const [patches, setPatches] = useState<Readonly<Record<string, AiAgentConversationPatch>>>({});
  const [sheet, setSheet] = useState(false);
  // «Новый чат» из листа отдаёт фокус полю, а не кнопке «≡», которая лист открыла.
  const toField = useRef(false);

  // Открытый разговор опрашивается прямо сейчас: его строка из опроса главнее строки сервера (продолжение «Идёт»).
  const rows = useMemo(
    () => mergeConversations(conversations, local, patches, AI_AGENT_CONVERSATIONS_MAX, activeId),
    [conversations, local, patches, activeId],
  );
  const locked = !canRun;
  const activeRow = activeId ? rows.find((one) => one.id === activeId) ?? (opened.run?.id === activeId ? opened.run : null) : null;

  function select(runId: string) {
    setSheet(false);
    if (runId === activeId) return;
    const row = rows.find((one) => one.id === runId);
    if (!row) return;
    setOpened((previous) => ({ n: previous.n + 1, runId, authority: row.sendAuthority, run: row, focus: false }));
    setActiveId(runId);
    // Строка опроса, оставшаяся с прошлого открытия, могла устареть: до первого опроса список и чат показывают одно — `row`.
    setPatches((previous) => {
      if (!(runId in previous)) return previous;
      const next = { ...previous };
      delete next[runId];
      return next;
    });
    replaceUrl(aiAgentHref(agentKey, { tab: "command", run: runId }));
  }

  function startNew() {
    if (sheet) toField.current = true;
    setSheet(false);
    if (activeId === null && opened.runId === null) {
      // Чат уже пустой: сбрасывать нечего (набранное осталось бы без поля), фокус — в поле (после закрытия листа).
      setTimeout(() => document.getElementById(`aia-text-${agentKey}`)?.focus(), 0);
      return;
    }
    setOpened((previous) => ({ n: previous.n + 1, runId: null, authority: false, run: null, focus: true }));
    setActiveId(null);
    replaceUrl(aiAgentHref(agentKey, { tab: "command", fresh: true }));
  }

  function started({ runId, prompt, authority, background }: Readonly<{ runId: string; prompt: string; authority: boolean; background: boolean }>) {
    const row: AiAgentConversationRow = {
      id: runId, status: "running", startedAt: new Date().toISOString(), endedAt: null, durationSeconds: null,
      promptPreview: prompt, summary: null, errorCode: null, errorMessage: null, costCents: 0, actionsCount: 0, sendAuthority: authority,
    };
    setLocal((previous) => ({ ...previous, [runId]: row }));
    if (background) return;
    setActiveId(runId);
    replaceUrl(aiAgentHref(agentKey, { tab: "command", run: runId }));
  }

  function updated(run: AiAgentRunRow) {
    const next = conversationPatch(run);
    setPatches((previous) => (conversationPatchChanged(previous[run.id], next) ? { ...previous, [run.id]: next } : previous));
  }

  // Новые черновики разговора дочитывает сервер: черновики открытого разговора он берёт из самого запуска по адресу `?run=`.
  // У разговора, открытого без него (последний за 12 часов), адрес сначала уточняется — иначе черновик старше 50 последних
  // черновиков агента не нашёлся бы.
  function draftsChanged() {
    if (activeId) replaceUrl(aiAgentHref(agentKey, { tab: "command", run: activeId }));
    onDraftsChanged?.();
  }

  const current = { key: agentKey, title: agentTitle, glyph, status: agents.find((agent) => agent.key === agentKey)?.status ?? null };
  const sidebar = (close: ReactNode) => (
    <NextChatSidebar
      current={current} agents={agents} rows={rows} activeId={activeId} now={now} fresh={activeId === null} locked={locked}
      hrefOf={(runId) => aiAgentHref(agentKey, { run: runId })} onSelect={select} onNew={startNew} close={close}
    />
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1" data-testid="v3-aia-workspace">
      <nav aria-label="Разговоры с агентом" className="hidden w-[260px] shrink-0 flex-col md:flex" data-testid="v3-aia-sidebar">{sidebar(null)}</nav>
      <div className="v3-evi-bg flex min-h-0 min-w-0 flex-1 flex-col md:my-2 md:me-2 md:rounded-xl md:border md:border-border" data-testid="v3-aia-chat-window">
        <NextChatHeader
          title={activeRow ? conversationPrompt(activeRow) : null} agentTitle={agentTitle} pageHref={aiAgentHref(agentKey, { tab: "overview" })}
          locked={locked} onNew={startNew} onSheet={() => setSheet(true)} sheetTriggerId={`aia-sheet-open-${agentKey}`}
        />
        {alerts ? <div className="relative z-10 shrink-0 px-4 pt-3 md:px-6"><div className="mx-auto grid w-full max-w-[45rem] gap-2">{alerts}</div></div> : null}
        <Console
          key={opened.n}
          agentKey={agentKey} agentTitle={agentTitle} autoSend={autoSend} canRun={canRun} blockedNote={blockedNote} noteAbove={noteAbove}
          canDirect={canDirect} canMakeTasks={canMakeTasks} initialRunId={opened.runId} initialRunAuthority={opened.authority} initialRun={opened.run}
          restore={opened.run ? aiAgentConsoleRestore(opened.run) : null} starters={starters} nextStep={nextStep} autoFocus={opened.focus}
          onStarted={started} onRunUpdate={updated} glyph={glyph} roleLine={roleLine} drafts={drafts} canDecideDrafts={canDecideDrafts} now={now}
          onDraftsChanged={draftsChanged}
        />
      </div>
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent
          side="left" showCloseButton={false} aria-describedby={undefined} data-testid="v3-aia-conversations-sheet"
          onCloseAutoFocus={(event) => {
            // Лист открывает обычная кнопка «≡», а не `SheetTrigger`: фокус возвращаем сами — ей, а после «Нового чата» — полю.
            event.preventDefault();
            const target = toField.current ? `aia-text-${agentKey}` : `aia-sheet-open-${agentKey}`;
            toField.current = false;
            document.getElementById(target)?.focus();
          }}
          className="bg-bg p-0 data-[side=left]:w-[min(20rem,calc(100vw-3rem))] data-[side=left]:sm:max-w-none md:hidden"
        >
          <SheetTitle className="sr-only">Разговоры с агентом</SheetTitle>
          <nav aria-label="Разговоры с агентом" className="flex min-h-0 flex-1 flex-col">
            {sidebar(
              <SheetClose className="inline-flex size-11 shrink-0 items-center justify-center rounded-ctl text-fg-2 hover:bg-surface-2 hover:text-fg" aria-label="Закрыть">
                <XIcon aria-hidden="true" className="size-5" />
              </SheetClose>,
            )}
          </nav>
        </SheetContent>
      </Sheet>
    </div>
  );
}
