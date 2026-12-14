/**
 * Кольцо доли: тёмная дуга на тёплой дорожке, в центре число и подпись. Цвет ничего не добавляет к слову — число в центре и есть
 * значение; дуга дальше 100% не идёт. Для читалки кольцо — картинка с тем же текстом.
 */
export function PlanRing({ percent, caption, size = 96 }: Readonly<{ percent: number; caption?: string; size?: number }>) {
  const r = 42;
  const length = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(100, percent)) / 100 * length;
  return (
    <div className="v3-ring" style={{ width: size, height: size }} role="img" aria-label={`${percent}%${caption ? ` ${caption}` : ""}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} className="v3-ring-track" />
        {filled > 0 ? <circle cx="50" cy="50" r={r} className="v3-ring-fill" strokeDasharray={`${filled} ${length}`} /> : null}
      </svg>
      <span className="v3-ring-label" aria-hidden="true">
        <b className="tabular-nums">{percent}%</b>
        {caption ? <span>{caption}</span> : null}
      </span>
    </div>
  );
}
