import type { TimelineAppModule } from "./country-timeline.ts";
import { CSCA_SESSIONS_HREF } from "./csca-path.ts";

/**
 * Маршруты модулей кабинета для ссылок «Пути поступления» (контракт §3 п. 6).
 * Шаг экзаменов Китая ведёт в раздел CSCA кабинета, а csca.cn остаётся
 * адресом запасного пути: если ключа модуля здесь нет, `selectCountryTimeline`
 * отдаёт внешнюю ссылку https://csca.cn. Тест
 * tests/portal-country-timeline-ui.test.mjs сверяет этот список с файлами
 * маршрутов, поэтому ссылка не уведёт на несуществующую страницу.
 *
 * В приложении (mobile/) тот же набор ключей: веб и приложение
 * добавляют модуль одним шагом, иначе пропадёт паритет.
 */
export const TIMELINE_MODULE_ROUTES: Readonly<Partial<Record<TimelineAppModule, string>>> = Object.freeze({
  // Ссылка шага называется «CSCA: даты сессий и регистрация»: она ведёт к сессиям на вкладке «Об экзамене», а не к урокам.
  csca: CSCA_SESSIONS_HREF,
});
