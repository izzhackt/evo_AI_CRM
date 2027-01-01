"use client";

import { SquarePen } from "lucide-react";
import { useMemo } from "react";

import type { EviFailure } from "@/lib/portal/evi";
import type { PortalStrings } from "@/lib/portal/i18n";
import { noteStaleDeployment } from "@/lib/stale-deployment";
import { useInlineStalePrompt, useStaleDeployment } from "@/lib/use-stale-deployment";

import { EviDock, keepEviFocus } from "./EviDock";
import { useEviMemory } from "./EviMemory";
import { EviRobot } from "./EviRobot";
import { EviThread } from "./EviThread";
import { useEviConversation, type EviAsk, type EviMessage, type EviOptions } from "./useEviConversation";

export type { EviMessage, EviOptions } from "./useEviConversation";

/**
 * Разговор с Эви: белое окно на обычном фоне кабинета (решение владельца 17.11.2026), одна ось разговора, живой робот у
 * последней реплики. До первого ответа — экран приветствия (крупный робот и имя по центру), шапка появляется с
 * разговором: неподвижный робот, имя и живая вторая строка — кто такой Эви или «печатает» с бегущими точками, пока он
 * пишет ответ. Номеров вопросов и полосы прогресса нет: это разговор, а не анкета (владелец 31.12.2026).
 * `ask` — серверное действие разговора; без него отправка честно говорит «Эви сейчас недоступен».
 * `offline` — модели нет вовсе: это видно сразу на приветствии, вместо вариантов — «Открыть каталог», поле закрыто.
 * `initial*` — состояние для статического рендера и проверок.
 * Разговор держится в памяти кабинета (`EviMemoryProvider` в оболочке), пока кабинет открыт. Вкладка пережила выпуск
 * (24.11.2026: сервер отвечает 409 «действие не найдено», и «Повторить» не помогло бы никогда) — вместо вариантов и поля
 * одна строка `stale` и «Обновить страницу»; общая карточка оболочки на это время скрыта.
 */
export function EviChat({ strings, ask, owner = null, offline = false, stale = null, initialMessages, initialOptions, initialFailure = null }: Readonly<{
  strings: PortalStrings<"professions">;
  ask?: EviAsk;
  /** Непрозрачная метка ученика: память кабинета отдаёт разговор только ему. */
  owner?: string | null;
  offline?: boolean;
  /** Слова «вышла новая версия» и «обновить страницу» (словарь оболочки кабинета). */
  stale?: Readonly<{ text: string; reload: string }> | null;
  initialMessages?: readonly EviMessage[];
  initialOptions?: EviOptions;
  initialFailure?: EviFailure | null;
}>) {
  const memory = useEviMemory(owner);
  // Ошибка прошлой сборки отмечает страницу: подсказку покажет и чат, и опросы кабинета остановятся.
  const checkedAsk = useMemo<EviAsk | undefined>(() => ask && (async (history) => {
    try {
      return await ask(history);
    } catch (error) {
      noteStaleDeployment(error);
      throw error;
    }
  }), [ask]);
  const chat = useEviConversation({ strings, ask: checkedAsk, memory, initialMessages, initialOptions, initialFailure: offline ? "unavailable" : initialFailure });
  const pageStale = useStaleDeployment();
  const showStale = pageStale && stale !== null && !offline;
  useInlineStalePrompt(showStale);

  return (
    <section className="pt-evi" aria-labelledby="pt-evi-name" data-intro={chat.intro ? "" : undefined}>
      {chat.intro ? null : (
        <div className="pt-evi-head">
          <span className="pt-evi-avatar" aria-hidden="true"><EviRobot face={chat.pending ? "thinking" : "happy"} settled still /></span>
          <div className="pt-evi-who">
            <h2 id="pt-evi-name" className="pt-evi-name">{strings["evi.name"]}</h2>
            {chat.pending ? (
              <p className="pt-evi-role" data-busy="">
                {strings["evi.typing"]}<span className="pt-evi-dots" aria-hidden="true"><i /><i /><i /></span>
              </p>
            ) : (
              <p className="pt-evi-role">{strings["evi.role"]}</p>
            )}
          </div>
          <button type="button" className="pt-evi-new" onClick={() => { chat.restart(); keepEviFocus(); }}>
            <SquarePen size={20} strokeWidth={2} aria-hidden="true" />
            <span className="pt-evi-new-label">{strings["evi.newChat"]}</span>
          </button>
        </div>
      )}
      <EviThread strings={strings} messages={chat.messages} round={chat.round} intro={chat.intro} pending={chat.pending} failure={chat.failure}
        listening={chat.draft.length > 0} poke={chat.pokes} />
      <EviDock
        strings={strings}
        options={chat.options}
        picked={chat.picked}
        failure={chat.failure}
        canRetry={chat.canRetry}
        intro={chat.intro}
        draft={chat.draft}
        pending={chat.pending}
        onDraft={chat.setDraft}
        onSend={chat.send}
        onToggle={chat.toggle}
        onRetry={chat.retry}
        onRestart={chat.restart}
        stale={showStale ? stale : null}
      />
    </section>
  );
}
