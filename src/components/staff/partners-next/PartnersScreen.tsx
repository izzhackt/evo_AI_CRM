import { EmptyState, HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { B2bBoard, B2bCard } from "@/lib/v3/b2b";
import type { B2bRead } from "@/lib/v3/b2b-source";

import { PartnerConversation } from "./PartnerConversation";
import { PartnerDetails } from "./PartnerDetails";
import { PartnerForm } from "./PartnerForm";
import { PartnersWorkspace } from "./PartnersWorkspace";

const HELP = "Школы, курсы, агентства и работодатели. Они не попадают в воронку и отчёты отдела продаж. "
  + "Первое письмо — почтой: одобрите, откройте в своей почте и отметьте отправленным. В WhatsApp и Instagram только отвечаем тем, кто написал.";

function openPartner(card: B2bRead<B2bCard> | null, readOnly: boolean, nowIso: string) {
  if (card?.status === "ready") {
    // Ключ по партнёру: начатый текст и сообщения об ошибках не переезжают в другую карточку.
    const { id } = card.value.partner;
    return (
      <>
        <PartnerConversation key={id} card={card.value} readOnly={readOnly} nowIso={nowIso} />
        <PartnerDetails key={`${id}-details`} card={card.value} readOnly={readOnly} nowIso={nowIso} />
      </>
    );
  }
  const missing = !card || card.status === "missing";
  return (
    <div className="flex min-w-0 items-center justify-center bg-bg @5xl:col-span-2">
      <EmptyState title={missing ? "Партнёр не найден" : "Не удалось открыть партнёра. Обновите страницу."}
        description={missing ? "Выберите другого в списке слева." : undefined} tone={missing ? "neutral" : "danger"} />
    </div>
  );
}

/** «Партнёры» на высоту окна: слева кто ждёт человека, в центре переписка и письмо, справа карточка организации. */
export function PartnersScreen({ board, card, selectedId, readOnly, nowIso }: Readonly<{
  board: B2bRead<B2bBoard>; card: B2bRead<B2bCard> | null; selectedId: string | null; readOnly: boolean; nowIso: string;
}>) {
  const ready = board.status === "ready" ? board.value : null;
  const empty = ready?.partners.length === 0;
  const title = (
    <div className="flex min-w-0 flex-col justify-center">
      <div className="flex items-center gap-1">
        <h1 className="t-page-title text-fg">Партнёры</h1>
        <HelpTip label="Пояснение: Партнёры">{HELP}</HelpTip>
      </div>
      {ready ? <p className="t-meta tabular-nums text-fg-2">Новых сегодня: {ready.newToday} из {ready.newLimit}</p> : null}
    </div>
  );
  const add = readOnly || !ready ? null : (
    <PartnerForm partner={null} trigger={<Button variant={empty ? "default" : "outline"}>Добавить партнёра</Button>} />
  );
  return (
    <main className="flex w-full flex-col bg-surface md:min-h-0 md:flex-1">
      <div className="flex min-h-0 flex-1 flex-col" data-testid="v3-partners">
        {ready && !empty ? (
          <PartnersWorkspace partners={ready.partners} selectedId={selectedId} nowIso={nowIso} title={title} action={add}>
            {openPartner(card, readOnly, nowIso)}
          </PartnersWorkspace>
        ) : (
          <>
            <header className="flex min-h-19 items-center border-b border-border px-4 py-2">{title}</header>
            <div className="flex flex-1 items-center justify-center bg-bg">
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
