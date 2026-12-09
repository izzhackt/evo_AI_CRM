/**
 * Значок «Китайского» — иероглиф «中» (первый знак «中文», «китайский язык») в рисунке Lucide: поле 24×24, только линии.
 * В Lucide такого значка нет, поэтому рисунок задан здесь один раз; веб и приложение собирают из него значок через
 * `createLucideIcon` своей библиотеки (решение владельца 09.12.2026: у «Китайского» — китайский знак, у «Английского» —
 * латинские буквы, без «文A»). Файл без зависимостей: его берёт и `mobile/` через `@web`.
 */
export const CHINESE_ICON_NAME = "chinese-zhong";

export const CHINESE_ICON_NODE: ReadonlyArray<readonly ["rect" | "path", Readonly<Record<string, string>>]> = [
  ["rect", { x: "4", y: "7", width: "16", height: "9", rx: "2", key: "zhong-box" }],
  ["path", { d: "M12 3v18", key: "zhong-stem" }],
];
