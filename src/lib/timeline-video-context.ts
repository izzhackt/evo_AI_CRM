/**
 * Где стоит ролик в пути (страница `/videos/<key>`, вид «карточка шага», выбор владельца 03.12.2026): страна, номер и
 * название шага, текст пункта и его остальные ссылки. Только из разобранного JSON пути, без базы: ключ - поле `video` у
 * ссылки пункта. Правила те же, что у `selectCountryTimeline`: только `approved` файл, только пункт `confirmed`, после
 * `validUntil` тексты с годом - `undated` (`null` скрывает пункт). Первое место в порядке файлов; нет места - `null`,
 * страница рисует ролик без карточки шага.
 */
import { COUNTRY_TIMELINES, type TimelineLink } from "./portal/country-timeline.ts";
import { isTimelineVideoKey } from "./timeline-video-links.ts";
import type { TimelineVideoLang } from "./timeline-video-player.ts";

type Words = Readonly<{ ru: string; ky: string }>;
type Text = Readonly<{ ru: string; ky: string; undated?: Words | null }>;
/** Ровно то, что нужно из разобранного пути: структурно, чтобы тест мог дать свой путь. */
type TimelineShape = Readonly<{
  status: string;
  validUntil: string;
  name: Words;
  steps: readonly Readonly<{
    order: number;
    title: Text;
    checklist: readonly Readonly<{ status: string; text: Text; links?: readonly TimelineLink[] }>[];
  }>[];
}>;

export type TimelineVideoContextLink = Readonly<{ id: string; label: string; href: string }>;

export type TimelineVideoContext = Readonly<{
  country: string;
  step: number;
  /** Всего шагов в пути страны: номер шага - его `order` среди них. */
  total: number;
  stepTitle: string;
  item: string;
  /** Внешние ссылки того же пункта (https из JSON); ссылка с модулем приложения - на свой https-адрес: страница публичная. Ролики не входят. */
  links: readonly TimelineVideoContextLink[];
}>;

/** `today` - YYYY-MM-DD (`todayForTimeline()`), как у пути в кабинете. */
export function timelineVideoContext(
  key: unknown,
  lang: TimelineVideoLang,
  today: string,
  timelines: Readonly<Record<string, TimelineShape>> = COUNTRY_TIMELINES,
): TimelineVideoContext | null {
  if (!isTimelineVideoKey(key)) return null;
  for (const timeline of Object.values(timelines)) {
    if (timeline.status !== "approved") continue;
    const datesHidden = today > timeline.validUntil;
    const show = (value: Text): string | undefined =>
      !datesHidden || !("undated" in value) ? value[lang] : value.undated ? value.undated[lang] : undefined;
    for (const step of timeline.steps) {
      for (const item of step.checklist) {
        if (!(item.links ?? []).some((link) => link.video === key)) continue;
        const stepTitle = show(step.title);
        const text = show(item.text);
        if (item.status !== "confirmed" || stepTitle === undefined || text === undefined) continue;
        return Object.freeze({
          country: timeline.name[lang],
          step: step.order,
          total: timeline.steps.length,
          stepTitle,
          item: text,
          links: Object.freeze((item.links ?? []).flatMap((link): TimelineVideoContextLink[] =>
            typeof link.url === "string" && /^https:\/\/[^\s]+$/u.test(link.url)
              ? [Object.freeze({ id: link.id, label: link.label[lang], href: link.url })]
              : [])),
        });
      }
    }
  }
  return null;
}
