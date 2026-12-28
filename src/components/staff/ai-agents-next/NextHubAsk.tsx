"use client";

import { useRef, useState } from "react";

import type { AiAgentKey } from "@/lib/ai-agents/contract";

import type { HubPick, HubStart } from "./hub-start";
import { NextHubComposer } from "./NextHubComposer";
import { NextHubTiles } from "./NextHubTiles";

/**
 * Выбор агента и поле поручения на старте хаба C: плитка, на которую нажали, — та, кому уйдёт поручение (состояние клиента,
 * без перехода); в поле она — упоминание «@ Агент ×» (холст P3 «Премиум», 29.11.2026). Сначала выбран первый агент в порядке
 * каталога, который сейчас берёт поручение. «×» снимает выбор: ни одна плитка не нажата, отправить некому, фокус — на ряд плиток.
 * Агент роли один (продажи; куратор одной страны; решение владельца 30.11.2026) — выбирать не из чего: ни ряда плиток, ни «×»,
 * только подпись «@ Агент» в поле (с «+» агентов без правил, у администратора, ряд остаётся: в нём эта ссылка).
 */
export function NextHubAsk({ picks, rules, assistant, disabled }: Readonly<{
  picks: readonly HubPick[];
  rules: HubStart["rules"];
  assistant: boolean;
  disabled: boolean;
}>) {
  const [key, setKey] = useState<AiAgentKey | null>(() => (picks.find((pick) => pick.ready) ?? picks[0])?.key ?? null);
  const box = useRef<HTMLDivElement>(null);
  const pick = picks.find((one) => one.key === key) ?? null;
  if (picks.length === 0) return null;
  const alone = picks.length === 1 && !rules;
  function clear() {
    setKey(null);
    requestAnimationFrame(() => box.current?.querySelector<HTMLButtonElement>("button[aria-pressed]")?.focus());
  }
  return (
    <div ref={box} className="contents">
      {alone ? null : <NextHubTiles picks={picks} rules={rules} assistant={assistant} selected={pick?.key} onSelect={setKey} />}
      <NextHubComposer pick={pick} onClear={alone ? undefined : clear} disabled={disabled} />
    </div>
  );
}
