// Единственная точка входа в Google Generative Language API (Gemini). Адрес, версия, заголовки, ключ и SDK файлов
// живут только здесь; вызывающие модули сами решают про повторы, таймауты, отмену, разбор ответа и коды ошибок.
// Модуль без `server-only` и без SDK: его читают тесты и сборки воркеров (импортёр базы знаний не должен тянуть
// @google/genai). SDK файлов - в соседнем gemini-files.ts.

export const GEMINI_ORIGIN = "https://generativelanguage.googleapis.com";
export const GEMINI_API_VERSION = "v1beta";

/** `models/<model>:<method>`; модель подставляется как есть, если вызывающий не просит кодировать её. */
export function geminiModelMethodUrl(model: string, method: string, options: Readonly<{ encodeModel?: boolean }> = {}): string {
  return `${GEMINI_ORIGIN}/${GEMINI_API_VERSION}/models/${options.encodeModel ? encodeURIComponent(model) : model}:${method}`;
}

/** Адрес файла в Files API по его имени `files/...`. */
export function geminiFileUri(name: string): string {
  return `${GEMINI_ORIGIN}/${GEMINI_API_VERSION}/${name}`;
}

export function geminiJsonHeaders(apiKey: string): Record<string, string> {
  return { "content-type": "application/json", "x-goog-api-key": apiKey };
}

/** Один POST с общими заголовками. `rejectRedirects` добавляет `redirect: "error"`; без него опции нет вовсе. */
export function geminiPostJson(
  dispatch: typeof fetch,
  url: string,
  request: Readonly<{ apiKey: string; body: string; signal: AbortSignal; rejectRedirects?: boolean }>,
): Promise<Response> {
  return dispatch(url, {
    method: "POST",
    ...(request.rejectRedirects ? { redirect: "error" as const } : {}),
    headers: geminiJsonHeaders(request.apiKey),
    body: request.body,
    signal: request.signal,
  });
}
