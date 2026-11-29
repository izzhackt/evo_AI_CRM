import type { Locale } from "@/lib/i18n-data";
import { APP_STORE_URL } from "@/lib/portal/app-store";
import { getPortalStrings } from "@/lib/portal/i18n";
import blackBadge from "../../public/brand/app-store/download-on-the-app-store-black-ru.svg";

/**
 * Официальный значок Apple «Загрузите в App Store» (29.11.2026) со ссылкой на приложение EVO для iPhone. Общий для входа
 * (Tailwind, одна светлая тема) и «Профиля» кабинета (portal.css, две темы). Размер задан в самом компоненте, как у
 * EvoLogo: он не зависит от того, какие таблицы стилей загружены, и их правило его не изменит. Это серверный компонент с
 * обычным `<img>`: `next/image` тянул бы лишний чанк JS и на вход сотрудников, где значка нет.
 *
 * Правила Apple (developer.apple.com/app-store/marketing/guidelines, прочитаны 29.11.2026):
 * - файл без единой правки: ни перекраски, ни обводки, ни тени, ни фильтра; поэтому и в CSS нет ни наведения, ни нажатия
 *   (значок нельзя менять, наклонять и оживлять);
 * - высота на экране не меньше 40 px: берём 44 px (она же размер касания), ширина по пропорциям файла;
 * - охранное поле вокруг — четверть высоты (11 px): соседние элементы ставит тот, кто вызывает, с промежутком от 12 px;
 * - один значок на экран; чёрный (предпочтительный у Apple) в обеих темах: серая рамка — часть файла и держит его на
 *   тёмной карточке кабинета, белый вариант не нужен;
 * - у Apple нет значка на кыргызском: для `ky` (и `en`, которого в кабинете нет, он читается как русский) берётся русский,
 *   как и тексты рядом.
 *
 * Имя ссылки задаёт aria-label (он начинается словами со значка, поэтому видимый текст входит в имя); сама картинка —
 * украшение (alt=""), иначе экранный диктор прочитал бы и ссылку, и картинку. Фокус рисуют общие правила ссылок.
 */

/** Высота значка на экране, px: Apple требует не меньше 40, а 44 ещё и размер касания. */
const BADGE_HEIGHT = 44;

export function AppStoreBadge({ locale }: Readonly<{ locale: Locale }>) {
  const strings = getPortalStrings("appStore", locale);
  return (
    <a
      href={APP_STORE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={strings.linkLabel}
      data-testid="app-store-link"
      // Радиус рамки фокуса повторяет скругление самого значка.
      style={{ display: "inline-flex", flexShrink: 0, borderRadius: 8 }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- статичный файл Apple из сборки, оптимизатор не нужен */}
      <img
        src={blackBadge.src}
        alt=""
        width={120}
        height={40}
        loading="lazy"
        decoding="async"
        style={{ height: BADGE_HEIGHT, width: "auto" }}
      />
    </a>
  );
}
