"use client";

import { useState } from "react";

import type { AiAgentKey } from "@/lib/ai-agents/contract";

import type { HubPick, HubStart } from "./hub-start";
import { NextHubComposer } from "./NextHubComposer";
import { NextHubTiles } from "./NextHubTiles";

/**
 * Выбор агента и поле поручения на старте хаба C: плитка, на которую нажали, — та, кому уйдёт поручение (состояние клиента,
 * без перехода). Сначала выбран первый агент в порядке каталога, который сейчас берёт поручение.
 */
export function NextHubAsk({ picks, rules, disabled }: Readonly<{ picks: readonly HubPick[]; rules: HubStart["rules"]; disabled: boolean }>) {
  const [key, setKey] = useState<AiAgentKey | undefined>(() => (picks.find((pick) => pick.ready) ?? picks[0])?.key);
  const pick = picks.find((one) => one.key === key) ?? picks[0];
  if (!pick) return null;
  return (
    <>
      <NextHubTiles picks={picks} rules={rules} selected={pick.key} onSelect={setKey} />
      <NextHubComposer pick={pick} disabled={disabled} />
    </>
  );
}
