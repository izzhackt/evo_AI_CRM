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
      return Response.json({ message: "view_as_read_only", error: "view_as_read_only", statusCode: "403" }, { status: 403 });
    }
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.set(VIEW_AS_HEADER, target);
    return send(input, { ...init, headers });
  };
}

type Reader = () => Promise<string | null>;
const registry = globalThis as typeof globalThis & { evoViewAsReader?: Reader };

/** Приложение говорит, как узнать «кого смотрят» в текущем запросе; в фоновых задачах читателя нет. */
export function setViewAsReader(reader: Reader): void {
  registry.evoViewAsReader = reader;
}

/** Для клиента без своих cookie (привилегированный ключ): иначе он записал бы что-то от имени того, кого смотрят. */
export const requestViewAsFetch: typeof fetch = async (input, init) => {
  const target = await registry.evoViewAsReader?.();
  return target ? viewAsFetch(target)(input, init) : fetch(input, init);
};
