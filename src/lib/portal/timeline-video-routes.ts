import { TIMELINE_VIDEO_KEY_PATTERN } from "../timeline-video-limits.ts";

/**
 * Один построитель адреса плеера `/videos/<key>?lang=ru|ky` (миграция 390, контракт пути §3 п. 6).
 * Веб передаёт без `base`: внутренняя ссылка, та же вкладка, с `&from=portal` - только тогда на странице есть «К моему
 * пути» (из приложения `/portal` увёл бы на вход в веб). Приложение передаёт `config.portalBaseUrl`: адрес https,
 * `linkTarget` открывает его в браузере (Р1: страница публичная, входить заново не нужно).
 * Ключ не по шаблону или `base` не https-origin - `null`, а не выдуманная ссылка: приложение открывает только https
 * (`linkTarget`), поэтому с http-адресом dev-сборки ссылки на видео нет, а не мёртвая кнопка.
 */
export function timelineVideoHref(key: string, lang: string, base?: string): string | null {
  if (typeof key !== "string" || !TIMELINE_VIDEO_KEY_PATTERN.test(key)) return null;
  const path = `/videos/${key}?lang=${lang === "ky" ? "ky" : "ru"}`;
  if (base === undefined) return `${path}&from=portal`;
  if (typeof base !== "string" || !/^https:\/\/[^\s/?#]+\/*$/u.test(base)) return null;
  return `${base.replace(/\/+$/u, "")}${path}`;
}

/** Карта для `selectCountryTimeline({ videos })`: только опубликованные ключи; ссылка без ключа в карте выпадает. */
export function timelineVideoHrefs(keys: readonly string[], lang: string, base?: string): Readonly<Record<string, string>> {
  const map: Record<string, string> = {};
  for (const key of keys) {
    const href = timelineVideoHref(key, lang, base);
    if (href) map[key] = href;
  }
  return Object.freeze(map);
}
