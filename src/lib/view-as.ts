/**
 * «Смотреть как»: администратор видит CRM глазами сотрудника и ничего не может изменить. Подмену личности и запрет записи
 * в базу делает сама база (миграция 490: заголовок делает транзакцию только для чтения). Здесь — то, что идёт мимо неё:
 * файлы и учётные записи. Модуль без зависимостей: его берут и фоновые задачи вместе с привилегированным клиентом.
 */
/** Что говорит форма, когда сохранить пробуют под чужими глазами: это не сбой, а задуманный запрет. */
export const VIEW_ONLY_MESSAGE = "Только просмотр: изменения недоступны.";
export const VIEW_AS_COOKIE = "evo_view_as";
export const VIEW_AS_HEADER = "x-evo-view-as";
/** Столько же действует разрешение в базе (start_view_as_v1). */
export const VIEW_AS_MAX_AGE_SECONDS = 8 * 60 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Cookie на несколько секунд: сервер сообщает странице, что действие пыталось что-то изменить и получило отказ. */
export const VIEW_AS_REFUSED_COOKIE = "evo_view_as_refused";

/** Кого смотрят по значению cookie; мусор — никого. */
export function viewAsTarget(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

/**
 * Файлы администратор открывает от себя: выдача ссылки записывается, и записать её надо на того, кто смотрит на самом деле.
 * PDF «Быстрых ответов» — нет: их просмотр ничего не записывает, а файл своей версии сотрудника виден только его глазами.
 */
export function viewAsOpensAsSelf(pathname: string): boolean {
  return /\/download$|^\/api\/v2\/document-versions\/zip$|^\/api\/v3\/(application-document-downloads|communication-media|team-chat-attachments|telephony\/recordings|university-forms|knowledge)(\/|$)/
    .test(pathname);
}

export type ViewAsState = Readonly<{
  people: readonly Readonly<{ id: string; name: string }>[];
  /** Подменённый вход этого запроса; null — администратор действует от себя. */
  viewing: Readonly<{ authUserId: string; email: string }> | null;
}>;

/** Ответ `view_as_state_v1`: не администратору база отвечает null. */
export function parseViewAsState(data: unknown): ViewAsState | null {
  const row = data as { people?: unknown; viewing?: unknown } | null;
  if (!row || !Array.isArray(row.people)) return null;
  const people = row.people.flatMap((person: { id?: unknown; name?: unknown } | null) =>
    person && viewAsTarget(person.id) && typeof person.name === "string" ? [{ id: person.id as string, name: person.name }] : []);
  const seen = row.viewing as { authUserId?: unknown; email?: unknown } | null | undefined;
  const viewing = seen && viewAsTarget(seen.authUserId) && typeof seen.email === "string"
    ? { authUserId: seen.authUserId as string, email: seen.email } : null;
  return { people, viewing };
}

/** Можно ли отправить этот запрос в Supabase, пока смотрят чужими глазами. */
export function viewAsAllows(url: string, method: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  // База: запись откатывает сама. Файлы: только ссылка на чтение и список. Вход: продлить и закрыть свой.
  return /\/rest\/v1\/|\/storage\/v1\/object\/(sign|list)\/|\/auth\/v1\/(token|logout)$/.test(new URL(url).pathname);
}

/** `fetch` для клиента Supabase, пока смотрят чужими глазами: называет, кого смотрят, и не пускает записи мимо базы. */
export function viewAsFetch(target: string, send: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (!viewAsAllows(request?.url ?? String(input), method)) {
      await reportViewAsRefusal();
      return Response.json({ message: "view_as_read_only", error: "view_as_read_only", statusCode: "403" }, { status: 403 });
    }
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.set(VIEW_AS_HEADER, target);
    const response = await send(input, { ...init, headers });
    // 25006 read_only_sql_transaction: так база отклоняет любую запись под чужими глазами.
    if (!response.ok && (await response.clone().json().catch(() => null))?.code === "25006") await reportViewAsRefusal();
    return response;
  };
}

type Reader = () => Promise<string | null>;
/** `report` — сказать странице об отказе; `quiet` — выполнить запись, о которой человек не просил, не сообщая. */
type Notice = Readonly<{ report: () => Promise<void>; quiet: <T>(work: () => Promise<T>) => Promise<T> }>;
const registry = globalThis as typeof globalThis & { evoViewAsReader?: Reader; evoViewAsNotice?: Notice };

export function setViewAsNotice(notice: Notice): void {
  registry.evoViewAsNotice = notice;
}

/** Попытка изменить что-то под чужими глазами, отклонённая без похода в базу или самой базой. */
export async function reportViewAsRefusal(): Promise<void> {
  await registry.evoViewAsNotice?.report();
}

/** Отметки «прочитано» и опросы страница шлёт сама: отказ в них — не то, о чём надо говорить человеку. */
export function quietViewAs<T>(work: () => Promise<T>): Promise<T> {
  return registry.evoViewAsNotice ? registry.evoViewAsNotice.quiet(work) : work();
}

/** Кого смотрят в этом запросе; в фоновых задачах и без просмотра — null. */
export async function viewAsCurrent(): Promise<string | null> {
  return await registry.evoViewAsReader?.() ?? null;
}

/** Эти маршруты страница зовёт сама: отказ им человеку не показывают. */
/** Эти маршруты страница зовёт сама (присутствие в чате, ответ помощника): отказ показывает сам компонент или молчит. */
const VIEW_AS_SILENT_ROUTES = [/^\/api\/v3\/inbox\/presence$/u, /^\/api\/v3\/ai-agent\/conversations\/[^/]+\/answer$/u];

/**
 * `fetch` самой страницы, пока смотрят чужими глазами. Отказ в записи (серверное действие или наш маршрут) не доходит
 * до экрана: вместо «не удалось, повторите» или ухода на «нет доступа» зовётся `refused`, а ответ так и не приходит.
 * Всё остальное проходит как есть.
 */
export function viewAsPageFetch(send: typeof fetch, page: Readonly<{
  origin: string;
  /** Забрать отметку сервера об отказе: true — была. */
  takeRefusal: () => boolean;
  refused: () => void;
}>): typeof fetch {
  const held = (): Promise<Response> => {
    page.refused();
    return new Promise<Response>(() => {});
  };
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (method === "GET" || method === "HEAD") return send(input, init);
    const url = new URL(request?.url ?? String(input), page.origin);
    if (url.origin !== page.origin) return send(input, init);
    if (new Headers(init?.headers ?? request?.headers).has("next-action")) {
      page.takeRefusal(); // старая отметка не должна задеть это действие
      const response = await send(input, init);
      return page.takeRefusal() ? held() : response;
    }
    const response = await send(input, init);
    if (response.status !== 403 || !url.pathname.startsWith("/api/") || VIEW_AS_SILENT_ROUTES.some((route) => route.test(url.pathname))) return response;
    return (await response.clone().json().catch(() => null))?.error === "view_as_read_only" ? held() : response;
  };
}

/** Приложение говорит, как узнать «кого смотрят» в текущем запросе; в фоновых задачах читателя нет. */
export function setViewAsReader(reader: Reader): void {
  registry.evoViewAsReader = reader;
}

/** Для клиента без своих cookie (привилегированный ключ): иначе он записал бы что-то от имени того, кого смотрят. */
export const requestViewAsFetch: typeof fetch = async (input, init) => {
  const target = await registry.evoViewAsReader?.();
  return target ? viewAsFetch(target)(input, init) : fetch(input, init);
};
