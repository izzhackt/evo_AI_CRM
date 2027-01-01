import Link from "next/link";

import { EmptyState, HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { B2bBoard, B2bCard, B2bKind } from "@/lib/v3/b2b";
import type { B2bGmailSend } from "@/lib/v3/b2b-gmail";
import type { B2bRead } from "@/lib/v3/b2b-source";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

import { FunnelBackLink } from "./FunnelBackLink";
import { PartnerCommand, type PartnerAgentState } from "./PartnerCommand";
import { PartnerConversation } from "./PartnerConversation";
import { PartnerForm } from "./PartnerForm";
import { PartnersWorkspace } from "./PartnersWorkspace";

const HELP = "Вузы, школы, агентства и другие организации-партнёры. В «Воронке продаж» они стоят в колонке «Сотрудничество», но в числа и отчёты отдела продаж не входят. "
  + "Первое письмо — почтой: «Открыть в почте», отправьте у себя и нажмите «Отметить отправленным». В WhatsApp и Instagram только отвечаем тем, кто написал.";

function openPartner(card: B2bRead<B2bCard> | null, kind: B2bKind | null, about: boolean, readOnly: boolean, nowIso: string,
  gmail: B2bGmailSend | null) {
  // Ключ по партнёру: начатый текст и сообщения об ошибках не переезжают в другую карточку.
  if (card?.status === "ready") {
    return <PartnerConversation key={card.value.partner.id} card={card.value} kind={kind} about={about} gmail={gmail} readOnly={readOnly}
      nowIso={nowIso} />;
  }
  const missing = !card || card.status === "missing";
  return (
    <div className="flex min-w-0 items-center justify-center bg-bg">
      <EmptyState title={missing ? "Партнёр не найден" : "Не удалось открыть партнёра. Обновите страницу."} tone={missing ? "neutral" : "danger"} />
    </div>
  );
}

/** «Партнёры» на высоту окна: слева кто ждёт человека и поручение агенту, справа переписка и следующее письмо. */
export function PartnersScreen({ board, card, selectedId, kind = null, about = false, gmail = null, readOnly, nowIso, agent = null,
  funnelHref = null }: Readonly<{
  board: B2bRead<B2bBoard>; card: B2bRead<B2bCard> | null; selectedId: string | null;
  gmail?: B2bGmailSend | null;
  /** Фильтр списка по виду организации из адреса. */
  kind?: B2bKind | null; about?: boolean; readOnly: boolean; nowIso: string;
  agent?: PartnerAgentState | null;
  /** Адрес доски, с которой пришли, — для «← Воронка продаж». */
  funnelHref?: string | null;
}>) {
  const ready = board.status === "ready" ? board.value : null;
  const empty = ready?.partners.length === 0;
  const selected = card?.status === "ready" ? card.value.partner : null;
  const command = agent && !readOnly && ready ? <PartnerCommand agent={agent} partner={selected} /> : null;
  const add = readOnly || !ready ? null : (
    <PartnerForm partner={null} trigger={<Button variant={empty ? "default" : "outline"}>{empty ? "Добавить партнёра" : "Добавить"}</Button>} />
  );
  const limitReached = ready !== null && ready.newToday >= ready.newLimit;
  const title = (
    <div className="grid gap-1">
      <FunnelBackLink href={funnelHref} />
      <div className="flex min-h-11 items-center gap-1">
        <h1 className="t-page-title text-fg">Партнёры</h1>
        <HelpTip label="Пояснение: Партнёры">
          {ready ? `${HELP} Новым сегодня написали: ${ready.newToday} из ${ready.newLimit}.` : HELP}
          {agent && !readOnly ? <Link href={aiAgentHref("b2b")} className="mt-2 block text-accent-text underline underline-offset-4">Страница агента</Link> : null}
        </HelpTip>
        {empty ? null : <div className="ml-auto">{add}</div>}
      </div>
      {limitReached ? <p className="t-meta text-fg-2">Новым на сегодня хватит: {ready.newToday} из {ready.newLimit}</p> : null}
    </div>
  );
  return (
    <main className="flex w-full flex-col bg-surface md:min-h-0 md:flex-1">
      <div className="flex min-h-0 flex-1 flex-col" data-testid="v3-partners">
        {ready && !empty ? (
          <PartnersWorkspace partners={ready.partners} selectedId={selectedId} kind={kind} nowIso={nowIso} title={title} command={command}
            view={{ about, letters: card?.status === "ready" ? card.value.feed.length : undefined }}>
            {openPartner(card, kind, about, readOnly, nowIso, gmail)}
          </PartnersWorkspace>
        ) : (
          <>
            <header className="p-4">{title}</header>
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-4">
              {ready ? (
                <EmptyState title="Партнёров пока нет" action={add} />
              ) : (
                <EmptyState title="Не удалось загрузить партнёров. Обновите страницу." tone="danger" />
              )}
              {command ? <div className="min-h-44 w-full max-w-sm"><div className="rounded-card border border-border">{command}</div></div> : null}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
