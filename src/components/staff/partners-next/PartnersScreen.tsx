import { EmptyState, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { B2bBoard, B2bCard } from "@/lib/v3/b2b";
import type { B2bRead } from "@/lib/v3/b2b-source";

import { PartnerCard } from "./PartnerCard";
import { PartnerCommand, type PartnerAgentState } from "./PartnerCommand";
import { PartnerForm } from "./PartnerForm";
import { PartnerList } from "./PartnerList";

const HELP = "Школы, курсы, агентства и работодатели. Они не попадают в воронку и отчёты отдела продаж. "
  + "Первое письмо — почтой: «Открыть письмо», затем «Отметить отправленным». В WhatsApp и Instagram только отвечаем тем, кто написал.";

function cardPanel(card: B2bRead<B2bCard> | null, readOnly: boolean, nowIso: string) {
  if (!card) return <EmptyState title="Выберите партнёра в списке" className="rounded-card border border-border bg-surface" />;
  // Ключ по партнёру: черновик формы и сообщения об ошибках не переезжают в другую карточку.
  if (card.status === "ready") return <PartnerCard key={card.value.partner.id} card={card.value} readOnly={readOnly} nowIso={nowIso} />;
  return (
    <EmptyState title={card.status === "missing" ? "Партнёр не найден" : "Не удалось открыть партнёра. Обновите страницу."}
      tone={card.status === "missing" ? "neutral" : "danger"} className="rounded-card border border-border bg-surface" />
  );
}

/** «Партнёры»: сверху поручение агенту, слева список по этапам, справа партнёр с перепиской по всем каналам. */
export function PartnersScreen({ board, card, selectedId, readOnly, nowIso, agent = null }: Readonly<{
  board: B2bRead<B2bBoard>; card: B2bRead<B2bCard> | null; selectedId: string | null; readOnly: boolean; nowIso: string;
  agent?: PartnerAgentState | null;
}>) {
  const ready = board.status === "ready" ? board.value : null;
  const selected = card?.status === "ready" ? card.value.partner : null;
  return (
    <PageShell title="Партнёры" help={HELP}
      meta={ready ? `Новых контактов сегодня: ${ready.newToday} из ${ready.newLimit}` : undefined}
      actions={readOnly || !ready ? undefined : (
        <PartnerForm partner={null} trigger={<Button variant={selectedId ? "outline" : "default"}>Добавить партнёра</Button>} />
      )}>
      {!ready ? (
        <EmptyState title="Не удалось загрузить партнёров. Обновите страницу." tone="danger" />
      ) : (
        <div className="grid gap-4" data-testid="v3-partners">
          {/* Ключ по партнёру: «не про него» и текст не переезжают в другую карточку. */}
          {agent && !readOnly ? <PartnerCommand key={selected?.id ?? "all"} agent={agent} partner={selected} /> : null}
          {ready.partners.length === 0 ? (
            <EmptyState title="Партнёров пока нет" description="Добавьте школу, курсы, агентство или работодателя."
              className="rounded-card border border-border bg-surface" />
          ) : (
            <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(240px,320px)_minmax(0,1fr)]">
              <PartnerList partners={ready.partners} selectedId={selectedId} />
              {cardPanel(card, readOnly, nowIso)}
            </div>
          )}
        </div>
      )}
    </PageShell>
  );
}
