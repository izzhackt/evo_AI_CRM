/** Раздел карточки партнёра: заголовок, одно действие знаком и содержимое; разделы отделяет линия, а не коробка. */
export function PartnerSection({ id, title, action, children }: Readonly<{
  id: string; title: string; action?: React.ReactNode; children: React.ReactNode;
}>) {
  return (
    <section aria-labelledby={id} className="grid gap-2 border-b border-border px-5 py-4">
      <div className="-my-2 flex min-h-11 items-center justify-between gap-2">
        <h3 id={id} tabIndex={-1} className="t-item text-fg outline-none">{title}</h3>
        {action ? <div className="-mr-3">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
