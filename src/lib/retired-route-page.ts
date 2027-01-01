/**
 * Страница для убранных адресов (№57): прокси отвечает 404 раньше входа и не зовёт ни один обработчик, но вместо пустого
 * белого экрана человек видит «Страница не найдена» и выход. Слова — те же, что у `(staff)/not-found.tsx`
 * (`chromeWords.notFound`); равенство держит тест. Модуль без импортов: он живёт в прокси.
 */
export const RETIRED_ROUTE_WORDS = Object.freeze({
  title: "Страница не найдена",
  text: "Ссылка устарела или адрес неверный.",
  action: "В мой раздел",
});

/** Цвета и радиус — из DESIGN.md (светлый стол, красное главное действие); стили разрешены своей CSP этой страницы. */
export const RETIRED_ROUTE_PAGE = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${RETIRED_ROUTE_WORDS.title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#f3f1ec;color:#202020}
main{max-width:40rem;padding:1.5rem}h1{margin:0 0 .75rem;font-size:1.5rem;line-height:2rem}p{margin:0 0 1.5rem;color:#4a4a4a}
a{display:inline-block;padding:.625rem 1rem;border-radius:8px;background:#d70217;color:#fff;font-weight:600;text-decoration:none}
a:focus-visible{outline:2px solid #202020;outline-offset:2px}</style></head>
<body><main><h1>${RETIRED_ROUTE_WORDS.title}</h1><p>${RETIRED_ROUTE_WORDS.text}</p><a href="/">${RETIRED_ROUTE_WORDS.action}</a></main></body></html>
`;

export const RETIRED_ROUTE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
