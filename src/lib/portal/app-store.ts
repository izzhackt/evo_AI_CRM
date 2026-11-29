/**
 * Приложение «EVO Admissions» для iPhone в App Store (в магазине с 29.11.2026): один адрес и одно правило, на каком
 * хосте Safari показывает свой баннер «Открыть в приложении».
 *
 * Приложение для тех, у кого уже есть аккаунт EVO: логин и пароль выдаёт EVO, регистрации в нём нет (только личная
 * ссылка менеджера `/apply?invite=…`). Поэтому на экране нет слов «скачайте и зарегистрируйтесь». Приложения для других
 * платформ не выпущены, и в текстах и ссылках о них ничего нет. Файл чистый (без server-only и React): его читает тест.
 *
 * Источники (прочитаны 29.11.2026):
 * - developer.apple.com/documentation/webkit/promoting-apps-with-smart-app-banners: метатег `apple-itunes-app` с `app-id`;
 *   баннер сам решает, поддерживает ли устройство приложение, и не появляется, если приложения нет в стране
 *   посетителя; во фрейме и в симуляторе iOS баннера нет; после закрытия при возврате на страницу не возвращается;
 * - developer.apple.com/app-store/marketing/guidelines: правила значка «Загрузите в App Store» (components/AppStoreBadge.tsx).
 */
import { platformAudienceForHost } from "../platform-public-origin.ts";

/** Числовой App Store ID. Тот же номер стоит в `ascAppId` у mobile/eas.json: тест следит, чтобы они не разошлись. */
export const APP_STORE_APP_ID = "6832879886";

/**
 * Адрес без страны: Apple сама ведёт посетителя в его магазин. На 29.11.2026 приложение есть в 39 странах, но не в США
 * и не в Китае: ни на экране, ни здесь «доступно везде» не обещается.
 */
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_APP_ID}`;

/**
 * Баннер Safari «Открыть в приложении» (`<meta name="apple-itunes-app" content="app-id=…">`): только на хосте кабинета
 * студента `app.evoadmissions.com`. На хосте сотрудников, на локальном и любом другом хосте — `null`, метатега нет.
 * Вход обслуживает оба хоста, поэтому правило здесь одно, а читает его корневой layout.
 *
 * `app-argument` не добавляется сознательно. Приложение разбирает один адрес, личную ссылку регистрации
 * `https://app.evoadmissions.com/apply?invite=<32 знака>` (mobile/src/features/registration/invite-link.ts, файл
 * apple-app-site-association: `src/lib/app-links.ts`); любой другой адрес в аргументе отправил бы приложение на экран
 * «страница не найдена». Для самой страницы приглашения аргумент возможен, но передачу из Safari в приложение без
 * устройства не проверить (баннера нет в симуляторе), поэтому по умолчанию его нет.
 */
export function smartAppBannerForHost(host: string | null): Readonly<{ appId: string }> | null {
  return platformAudienceForHost(host) === "student" ? { appId: APP_STORE_APP_ID } : null;
}
