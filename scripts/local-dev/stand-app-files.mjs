/**
 * Что нужно чистой копии портала локального стенда (mobile-dev-stack.mjs) сверх корневых настроек.
 *
 * Код из src берёт часть файлов снаружи src (например, список фото вузов). Без них копия отвечает 500, поэтому
 * такие файлы находятся по самим импортам: новый импорт не требует править стенд руками.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

/** Каталоги, которые копируются целиком. assets читается во время работы (шаблон анкеты, шрифт PDF), импортом этого не видно. */
export const APP_DIRS = Object.freeze(["src", "public", "assets"]);

const SOURCE = /\.[cm]?[jt]sx?$/u;
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](\.\.?\/[^"']+)["']/gu;
const EXTENSIONS = ["", ".ts", ".tsx", ".mjs", ".js", ".json", "/index.ts", "/index.tsx"];

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/** Пути (от корня репозитория) файлов вне APP_DIRS, которые импортирует код из src. */
export function filesImportedOutsideApp(root) {
  const found = new Set();
  for (const entry of readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !SOURCE.test(entry.name)) continue;
    const text = readFileSync(join(entry.parentPath, entry.name), "utf8");
    for (const [, specifier] of text.matchAll(RELATIVE_IMPORT)) {
      const base = resolve(entry.parentPath, specifier);
      const file = EXTENSIONS.map((extension) => `${base}${extension}`).find(isFile);
      if (!file) continue;
      const path = relative(root, file).split(sep).join("/");
      if (!path.startsWith("../") && !APP_DIRS.includes(path.split("/")[0])) found.add(path);
    }
  }
  return [...found].sort();
}
