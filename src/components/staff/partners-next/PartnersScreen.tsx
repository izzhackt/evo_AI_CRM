import { EmptyState, HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { B2bBoard, B2bCard } from "@/lib/v3/b2b";
import type { B2bRead } from "@/lib/v3/b2b-source";

import { PartnerConversation } from "./PartnerConversation";
import { PartnerForm } from "./PartnerForm";
import { PartnersWorkspace } from "./PartnersWorkspace";

const HELP = "Школы, курсы, агентства и работодатели. Они не попадают в воронку и отчёты отдела продаж. "
  + "Первое письмо — почтой: одобрите, откройте в своей почте и отметьте отправленным. В WhatsApp и Instagram только отвечаем тем, кто написал.";

function openPartner(card: B2bRead<B2bCard> | null, readOnly: boolean, nowIso: string) {
  // Ключ по партнёру: начатый текст и сообщения об ошибках не переезжают в другую карточку.
  if (card?.status === "ready") return <PartnerConversation key={card.value.partner.id} card={card.value} readOnly={readOnly} nowIso={nowIso} />;
  const missing = !card || card.status === "missing";
  return (
    <div className="flex min-w-0 items-center justify-center bg-bg">
      <EmptyState title={missing ? "Партнёр не найден" : "Не удалось открыть партнёра. Обновите страницу."}
        description={missing ? "Выберите другого в списке слева." : undefined} tone={missing ? "neutral" : "danger"} />
    </div>
  );
}

/** «Партнёры» на высоту окна: слева кто ждёт человека, справа переписка и следующее письмо. */
export function PartnersScreen({ board, card, selectedId, readOnly, nowIso }: Readonly<{
  board: B2bRead<B2bBoard>; card: B2bRead<B2bCard> | null; selectedId: string | null; readOnly: boolean; nowIso: string;
}>) {
  const ready = board.status === "ready" ? board.value : null;
  const empty = ready?.partners.length === 0;
  const add = readOnly || !ready ? null : (
    <PartnerForm partner={null} trigger={<Button variant={empty ? "default" : "outline"}>{empty ? "Добавить партнёра" : "Добавить"}</Button>} />
  );
  const limitReached = ready !== null && ready.newToday >= ready.newLimit;
  const title = (
    <div className="grid gap-1">
      <div className="flex min-h-11 items-center gap-1">
        <h1 className="t-page-title text-fg">Партнёры</h1>
        <HelpTip label="Пояснение: Партнёры">{ready ? `${HELP} Новым сегодня написали: ${ready.newToday} из ${ready.newLimit}.` : HELP}</HelpTip>
        {empty ? null : <div className="ml-auto">{add}</div>}
      </div>
      {limitReached ? <p className="t-meta text-fg-2">Новым на сегодня хватит: {ready.newToday} из {ready.newLimit}</p> : null}
    </div>
  );
  return (
    <main className="flex w-full flex-col bg-surface md:min-h-0 md:flex-1">
      <div className="flex min-h-0 flex-1 flex-col" data-testid="v3-partners">
        {ready && !empty ? (
          <PartnersWorkspace partners={ready.partners} selectedId={selectedId} nowIso={nowIso} title={title}>
            {openPartner(card, readOnly, nowIso)}
          </PartnersWorkspace>
        ) : (
          <>
            <header className="p-4">{title}</header>
            <div className="flex flex-1 items-center justify-center">
              {ready ? (
                <EmptyState title="Партнёров пока нет" description="Добавьте школу, курсы, агентство или работодателя." action={add} />
              ) : (
                <EmptyState title="Не удалось загрузить партнёров. Обновите страницу." tone="danger" />
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
