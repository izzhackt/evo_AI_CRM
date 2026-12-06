import type { ReactNode } from "react";

/**
 * Карточка студента наверху «Профиля» (03.11.2026): имя из профиля 196, метки
 * страны и этапа; круга с инициалами нет (решение владельца 07.12.2026). Справа — действие
 * аккаунта («Выйти»), под чертой — строка-ссылка (результаты тестов). Ссылку
 * и серверное действие передаёт страница: они остаются в её исходнике.
 */
export function ProfileHero({
  displayName,
  chips,
  action,
  footer,
}: Readonly<{
  displayName: string;
  /** Короткие метки под именем: страна поступления, этап дела. Пустой — без строки. */
  chips: readonly string[];
  action: ReactNode;
  footer: ReactNode;
}>) {
  return (
    <section aria-labelledby="portal-profile-data" className="pt-profile-hero">
      <div className="pt-profile-hero-main">
        <div className="pt-profile-identity">
          <h2 id="portal-profile-data" className="pt-profile-name">{displayName}</h2>
          {chips.length > 0 ? (
            <ul className="pt-profile-chips">
              {chips.map((chip) => <li key={chip} className="pt-chip">{chip}</li>)}
            </ul>
          ) : null}
        </div>
        <div className="pt-profile-hero-action">{action}</div>
      </div>
      <div className="pt-profile-hero-foot">{footer}</div>
    </section>
  );
}
