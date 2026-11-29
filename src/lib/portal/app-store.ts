/**
 * Приложение «EVO Admissions» для iPhone в App Store (в магазине с 29.11.2026): один адрес и одно правило, где Safari
 * показывает свой баннер «Открыть в приложении».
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
 * Адрес с магазином Кыргызстана (`kg`). Без страны (`apps.apple.com/app/id…`) Apple отправляет любого, кроме iPhone, в
 * магазин США, где приложения нет, и страница отвечает 404 (проверено 29.11.2026: без страны 404, `kg` 200); на iPhone
 * работают оба. На 29.11.2026 приложение есть в 39 странах, но не в США и не в Китае: ни на экране, ни здесь «доступно
 * везде» не обещается.
 */
export const APP_STORE_URL = `https://apps.apple.com/kg/app/id${APP_STORE_APP_ID}`;

/**
 * Баннер Safari «Открыть в приложении» (`<meta name="apple-itunes-app" content="app-id=…">`): только на хосте кабинета
 * студента `app.evoadmissions.com`. На хосте сотрудников, на локальном и любом другом хосте — `null`, метатега нет.
 * Вход обслуживает оба хоста, поэтому правило по хосту, а читает его корневой layout.
 *
 * Страница `/apply` без `invite=` баннера не получает: человек пришёл не по личной ссылке, а приложение без токена
 * просит вставить ссылку из письма. Это уже «скачайте и зарегистрируйтесь», которого здесь не пишем. `requestPath` — путь
 * и строка запроса из заголовка `x-evo-pathname`, который ставит src/proxy.ts; без него (`null`) страницу не узнать, и
 * действует одно правило хоста (баннер не пропадает молча, если заголовок исчезнет).
 *
 * `app-argument` не добавляется сознательно. Приложение разбирает один адрес, личную ссылку регистрации
 * `https://app.evoadmissions.com/apply?invite=<32 знака>` (mobile/src/features/registration/invite-link.ts, файл
 * apple-app-site-association: `src/lib/app-links.ts`); любой другой адрес в аргументе отправил бы приложение на экран
 * «страница не найдена». Для самой страницы приглашения аргумент возможен, но передачу из Safari в приложение без
 * устройства не проверить (баннера нет в симуляторе), поэтому по умолчанию его нет.
 */
export function smartAppBannerForHost(
  host: string | null,
  requestPath: string | null = null,
): Readonly<{ appId: string }> | null {
  if (platformAudienceForHost(host) !== "student") return null;
  if (isApplyWithoutInvite(requestPath)) return null;
  return { appId: APP_STORE_APP_ID };
}

/** `/apply` (и `/apply/`) без непустого `invite`: экран «нужна личная ссылка» и анкета для уже вошедшего. */
function isApplyWithoutInvite(requestPath: string | null): boolean {
  if (requestPath === null) return false;
  const query = requestPath.indexOf("?");
  const path = query === -1 ? requestPath : requestPath.slice(0, query);
  if (path.replace(/\/+$/u, "") !== "/apply") return false;
  const invite = new URLSearchParams(query === -1 ? "" : requestPath.slice(query + 1)).get("invite");
  return (invite ?? "").trim() === "";
}
