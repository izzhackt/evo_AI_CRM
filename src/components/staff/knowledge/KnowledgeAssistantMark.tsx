"use client";

import { useEffect, useId, useRef, useState } from "react";

import { HelpTip } from "@/components/kit/HelpTip";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import {
  ASSISTANT_AUDIENCES, ASSISTANT_AUDIENCE_LABEL, ASSISTANT_SYNC_LABEL, ASSISTANT_UNDER_REVIEW_LABEL,
  type AssistantAudience, type AssistantPage,
} from "@/lib/v3/assistant-knowledge";

import { QUEUE_CONFIRM } from "../queue/queue-buttons";
import { knowledgeFetch } from "./client";

type Loaded = Readonly<{ state: "loading" }> | Readonly<{ state: "failed" }> | Readonly<{ state: "ready"; page: AssistantPage | null }>;

/** Пока помощник читает новую версию, состояние перечитывается: раз в 15 с, не больше 20 раз. */
const POLL_MS = 15_000;
const POLL_LIMIT = 20;

/**
 * «Помощник в чате» на странице «Базы знаний»: кому помощник может пересказать этот текст. Правка страницы доходит до него сама.
 * «Можно говорить клиенту» — только после подтверждения: эти слова могут оказаться в ответе клиенту. `underReview` — на странице
 * открыт вопрос «На уточнении»: отметка остаётся, но помощник страницу пока не берёт.
 */
export function KnowledgeAssistantMark({ nodeId, version, underReview }: Readonly<{ nodeId: string; version: number; underReview: boolean }>) {
  const id = useId();
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Тот же id при повторе после неизвестного итога: база вернёт прежнюю квитанцию. */
  const request = useRef<Readonly<{ audience: AssistantAudience; id: string }> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    knowledgeFetch<AssistantPage | null>(`assistant/${nodeId}`, { signal: controller.signal }).then(
      (page) => { if (!controller.signal.aborted) setLoaded({ state: "ready", page }); },
      () => { if (!controller.signal.aborted) setLoaded({ state: "failed" }); },
    );
    return () => controller.abort();
  }, [nodeId, version, attempt]);

  const pending = loaded.state === "ready" && loaded.page?.sync === "pending";
  useEffect(() => {
    // Во время сохранения не читаем: старый ответ не должен перебить новую отметку.
    if (!pending || saving) return;
    const controller = new AbortController();
    let left = POLL_LIMIT;
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (--left === 0) clearInterval(timer);
      knowledgeFetch<AssistantPage | null>(`assistant/${nodeId}`, { signal: controller.signal }).then(
        (page) => { if (!controller.signal.aborted) setLoaded({ state: "ready", page }); },
        () => undefined,
      );
    }, POLL_MS);
    return () => { clearInterval(timer); controller.abort(); };
  }, [pending, saving, nodeId, version]);

  async function save(audience: AssistantAudience, confirmed: boolean) {
    if (request.current?.audience !== audience) request.current = { audience, id: crypto.randomUUID() };
    setSaving(true);
    setFailed(false);
    try {
      const page = await knowledgeFetch<AssistantPage>(`assistant/${nodeId}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: request.current.id, audience, confirmed }),
      });
      request.current = null;
      setLoaded({ state: "ready", page });
      setAsking(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  if (loaded.state === "loading") return null;
  if (loaded.state === "failed") {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="knowledge-assistant" data-state="failed">
        <p role="alert" className="t-body-compact text-danger">Не удалось узнать, видит ли страницу помощник в чате.</p>
        <Button variant="outline" onClick={() => { setLoaded({ state: "loading" }); setAttempt((value) => value + 1); }}>Повторить</Button>
      </div>
    );
  }
  const { page } = loaded;
  if (page === null) return null;
  const sync = underReview && page.audience !== "none" ? ASSISTANT_UNDER_REVIEW_LABEL : ASSISTANT_SYNC_LABEL[page.sync];
  return (
    <div className="mt-3 grid gap-2" data-testid="knowledge-assistant" data-audience={page.audience}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-audience`} className="t-label text-fg-2">Помощник в чате</label>
          <HelpTip label="Пояснение: Помощник в чате">После изменения текста страницы разрешение на автоматические ответы нужно дать заново.</HelpTip>
        </div>
        <div className="w-64">
          <NativeSelect id={`${id}-audience`} value={asking ? "client" : page.audience} disabled={saving}
            onChange={(event) => {
              const next = event.target.value as AssistantAudience;
              setFailed(false);
              if (next === "client" && page.audience !== "client") setAsking(true);
              else { setAsking(false); if (next !== page.audience) void save(next, false); }
            }}>
            {ASSISTANT_AUDIENCES.map((value) => <option key={value} value={value}>{ASSISTANT_AUDIENCE_LABEL[value]}</option>)}
          </NativeSelect>
        </div>
        <p role="status" className="t-meta text-fg-3">{saving ? "Сохраняем…" : asking ? "" : sync}</p>
      </div>
      {asking ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Подтверждение">
          <p className="w-full t-body-compact text-fg">Помощник сможет пересказать эту страницу клиенту. Внутренних цен и заметок в ней нет?</p>
          <button type="button" className={QUEUE_CONFIRM} disabled={saving} onClick={() => void save("client", true)}>Да, можно клиенту</button>
          <Button variant="outline" disabled={saving} onClick={() => setAsking(false)}>Отмена</Button>
        </div>
      ) : null}
      {failed ? <p role="alert" className="t-body-compact text-danger">Отметка не сохранена. Попробуйте ещё раз.</p> : null}
    </div>
  );
}
