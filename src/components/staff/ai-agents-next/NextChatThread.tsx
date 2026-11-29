"use client";

import { useMemo, type ReactNode } from "react";

import { AnswerActions } from "@/components/staff/ai-agents/AnswerActions";
import { Entry, StepsGroup } from "@/components/staff/ai-agents/ChatTimeline";
import { Markdown } from "@/components/staff/ai-agents/Markdown";
import { Button } from "@/components/ui/button";
import type { AiAgentDraftRow } from "@/lib/ai-agents/contract";
import { groupChatItems, type ChatItem } from "@/lib/v3/ai-agents-view";

import { DRAFTS_AT_END, draftSlots } from "./chat-model";
import type { HubGlyph } from "./hub-model";
import { NextChatDraft } from "./NextChatDraft";
import { NextChatTile } from "./NextChatTile";

/** Колонка агента: на компьютере плитка 28 px слева от текста (холст «Чат C v2»), на телефоне текст во всю ширину. */
export const AGENT_ROW = "grid grid-cols-[minmax(0,1fr)] md:grid-cols-[1.75rem_minmax(0,1fr)] md:gap-x-3.5";
const AFTER_TILE = "md:col-start-2";

function Drafts({ drafts, canDecide, now }: Readonly<{ drafts: readonly AiAgentDraftRow[]; canDecide: boolean; now: string }>) {
  return <ul aria-label="Черновики ответов" className="flex flex-col gap-2.5">{drafts.map((draft) => <NextChatDraft key={draft.id} draft={draft} canDecide={canDecide} now={now} />)}</ul>;
}

/**
 * Лента разговора с агентом в полноэкранном чате (холст «Чат C v2», 28.11.2026): реплика сотрудника — графитовое облачко
 * справа, ответ агента — простой текст без рамки с плиткой агента слева, под ответом — его черновики ответов клиентам
 * (из данных запуска) и прежние «Скопировать», «Сделать задачей» и итог запуска. Ход работы — свёрнутой строкой (у идущего
 * оборота — одна строка хода внизу, `tail`), статусы и ошибки — словами (у последней ошибки — «Повторить»). Появление новых
 * реплик — то же, что у `ChatTimeline`.
 */
export function NextChatThread({
  items, glyph, agentTitle, runMeta, allowTask, working, staticIds, onRetry, drafts, canDecide, now, tail = null,
}: Readonly<{
  items: readonly ChatItem[];
  glyph: HubGlyph;
  agentTitle: string;
  runMeta: string | null;
  allowTask: boolean;
  working: boolean;
  staticIds: ReadonlySet<string> | null;
  onRetry?: () => void;
  drafts: readonly AiAgentDraftRow[];
  canDecide: boolean;
  now: string;
  /** Строка хода работы — последней в ленте. */
  tail?: ReactNode;
}>) {
  const blocks = useMemo(() => groupChatItems(items), [items]);
  const slots = useMemo(() => draftSlots(blocks, drafts), [blocks, drafts]);
  const lastAgent = blocks.findLastIndex((block) => block.kind === "agent");
  const lastUser = blocks.findLastIndex((block) => block.kind === "user");
  const animate = (id: string) => staticIds !== null && !staticIds.has(id);
  const late = slots.get(DRAFTS_AT_END);
  return (
    <ol className="flex flex-col gap-7" data-testid="v3-aia-timeline">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "user":
            return (
              <Entry key={block.id} kind="user" animate={animate(block.id)} className="flex justify-end">
                <p className="max-w-[80%] whitespace-pre-wrap break-words rounded-[20px_20px_6px_20px] bg-fg px-4 py-2.5 t-body text-surface md:max-w-[75%]">
                  <span className="sr-only">Вы: </span>{block.text}
                </p>
              </Entry>
            );
          case "agent": {
            const own = slots.get(index);
            return (
              <Entry key={block.id} kind="agent" animate={animate(block.id)} className={AGENT_ROW}>
                <NextChatTile glyph={glyph} className="max-md:hidden" />
                <div className="flex min-w-0 flex-col gap-3.5">
                  <div className="[&_.t-body]:text-fg md:[&_.t-body]:leading-[1.625]"><span className="sr-only">{agentTitle}: </span><Markdown source={block.text} /></div>
                  {own ? <Drafts drafts={own} canDecide={canDecide} now={now} /> : null}
                  <AnswerActions text={block.text} allowTask={allowTask} meta={index === lastAgent ? runMeta : null} />
                </div>
              </Entry>
            );
          }
          case "steps": {
            // Пока агент работает, ход текущего оборота говорит одна строка внизу (`tail`: шаг и время) — второй строки
            // «Ход работы · шаг N · …» с тем же словом нет; закончил — серия встаёт на место свёрнутой, как в «Истории работы».
            const live = working && index > lastUser;
            if (live && tail) return null;
            return <li key={block.id} data-kind="steps" className={AGENT_ROW}><div className={AFTER_TILE}><StepsGroup steps={block.steps} working={live} /></div></li>;
          }
          case "status":
            return (
              <li key={block.id} data-kind="status" className="flex items-center gap-3 t-meta text-fg-3">
                <span aria-hidden="true" className="h-px flex-1 bg-border" />
                <span className={block.tone === "ok" ? "text-fg-2" : block.tone === "warn" ? "text-warn" : ""}>{block.text}</span>
                <span aria-hidden="true" className="h-px flex-1 bg-border" />
              </li>
            );
          case "error":
            return (
              <li key={block.id} data-kind="error" className={AGENT_ROW}>
                <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card bg-danger-weak px-3 py-2 ${AFTER_TILE}`}>
                  <p role="alert" className="min-w-0 flex-1 t-body-compact text-danger">{block.text}</p>
                  {onRetry && index === blocks.length - 1 ? <Button type="button" variant="outline" onClick={onRetry} data-testid="v3-aia-retry">Повторить</Button> : null}
                </div>
              </li>
            );
        }
      })}
      {late ? <li data-kind="drafts" className={AGENT_ROW}><div className={AFTER_TILE}><Drafts drafts={late} canDecide={canDecide} now={now} /></div></li> : null}
      {tail ? <li data-kind="progress" className={AGENT_ROW}>{tail}</li> : null}
    </ol>
  );
}
