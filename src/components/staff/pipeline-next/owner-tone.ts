/**
 * Точка ответственного в «Воронке продаж» (просьба владельца 26.12.2026): у каждого менеджера свой постоянный цвет из восьми
 * токенов `--owner-1…8` (staff.css). Номер — место человека в списке ответственных, упорядоченном по постоянному коду
 * (`membershipId`), поэтому у двух людей из списка цвета не совпадают, пока их не больше восьми. Кого в списке нет — номер по
 * хешу кода: цвет тот же при каждом открытии.
 */
export const OWNER_TONE_COUNT = 8;

export function ownerToneOrder(membershipIds: readonly string[]): ReadonlyMap<string, number> {
  const unique = [...new Set(membershipIds)].sort();
  return new Map(unique.map((id, index) => [id, (index % OWNER_TONE_COUNT) + 1]));
}

export function ownerTone(membershipId: string | null | undefined, order: ReadonlyMap<string, number>): number | null {
  if (!membershipId) return null;
  const known = order.get(membershipId);
  if (known) return known;
  let hash = 0;
  for (const char of membershipId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (hash % OWNER_TONE_COUNT) + 1;
}
