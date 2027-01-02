import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import type { CscaHomeCardView } from "@/lib/portal/csca-home-card";

/**
 * Карточка CSCA на «Главной» (Q16, 18.10.2026; 31.12.2026 ведёт учиться): что дальше, сколько тем пройдено, ближайшая
 * сессия и одна кнопка прямо на этот шаг. `primary` — красная кнопка там, где на «Главной» нет своего главного действия
 * (до договора). Что показывать и кому, решает `selectCscaHomeCard`.
 */
export function CscaHomeCard({ view, primary = false }: { view: CscaHomeCardView; primary?: boolean }) {
  return (
    <article className="pt-home-card pt-home-csca">
      <h3 id="home-csca" className="pt-home-card-title">{view.title}</h3>
      <p className="pt-home-csca-next">{view.next}</p>
      {view.progress ? (
        <>
          <p className="pt-home-card-body">{view.progress.label}</p>
          <span className="pt-home-csca-meter" aria-hidden="true">
            <span style={{ transform: `scaleX(${view.progress.total > 0 ? view.progress.done / view.progress.total : 0})` }} />
          </span>
        </>
      ) : null}
      {/*
        Срок регистрации (`view.session.registration`) есть в модели, намеренно не рисуется (19.11.2026): та же дата
        уже стоит строкой в «Ближайших датах» рядом, второй раз она ничего не сообщает.
      */}
      {view.session ? (
        <p className="pt-home-card-meta pt-home-csca-session">
          <span>{view.session.line}</span>
        </p>
      ) : null}
      <p className="pt-home-card-action">
        <IntentPrefetchLink className={primary ? "pt-btn" : "pt-btn-ghost"} href={view.href} aria-describedby="home-csca">
          {view.action}
        </IntentPrefetchLink>
      </p>
    </article>
  );
}
