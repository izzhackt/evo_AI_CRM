import type { ReactNode } from "react";

import type { HubGlyph } from "./hub-model";
import { NextChatTile } from "./NextChatTile";

/**
 * Пустой (новый) чат (холст «Чат C v2»): светлая плитка агента, его имя — единственный h1 страницы, пока разговора нет, — и
 * одно предложение о том, что он делает. Писать нельзя — под ним причина словами и действие первого несделанного шага.
 */
export function NextChatIntro({ glyph, agentTitle, roleLine, heading, locked = null }: Readonly<{
  glyph: HubGlyph;
  agentTitle: string;
  roleLine: string;
  /** h1 — у нового чата; у открытого разговора h1 — его название в шапке. */
  heading: boolean;
  /** Почему писать нельзя и что сделать; null — писать можно. */
  locked?: Readonly<{ note: string | null; action: ReactNode }> | null;
}>) {
  const Title = heading ? "h1" : "p";
  return (
    <div className="flex flex-col items-center gap-4 text-center" data-testid="v3-aia-intro">
      <NextChatTile glyph={glyph} size="lg" />
      <div className="flex flex-col items-center gap-1.5">
        <Title className="t-page-title text-fg">{agentTitle}</Title>
        {roleLine ? <p className="max-w-[27.5rem] text-balance t-body-compact text-fg-3">{roleLine}</p> : null}
      </div>
      {locked ? (
        <div className="mt-2 grid max-w-[52ch] justify-items-center gap-1" data-testid="v3-aia-locked">
          <p className="t-item text-fg">Писать агенту пока нельзя</p>
          {locked.note ? <p className="t-body-compact text-fg-2">{locked.note}</p> : null}
          {locked.action ? <div className="mt-3 flex justify-center">{locked.action}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
