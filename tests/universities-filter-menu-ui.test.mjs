// Фильтр каталога «Университетов» (28.12.2026) в Chromium: настоящий `FilterMenu`, варианты выдуманы. Проверяется, что происходит
// от нажатия и с клавиатуры: какой адрес открывается, что закрывается и куда возвращается фокус.
//
//   node --conditions=react-server --experimental-strip-types --test tests/universities-filter-menu-ui.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const CITIES = ["Аньшань", "Баодин", "Вэйфан", "Гуанчжоу", "Далянь", "Нанкин", "Пекин", "Сиань", "Ухань", "Шанхай"];

// Хозяин меню — как на странице: переход меняет адрес, а новый выбор приходит в меню новыми свойствами.
const ENTRY = `
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { FilterMenu } from "./src/components/staff/list-next/FilterMenu.tsx";
const CITIES = ${JSON.stringify(CITIES)};
window.__opened = [];
function menuOf(key, label, all, names, chosen, link) {
  const href = (value) => "/universities" + (value ? "?" + key + "=" + value : "");
  const option = (name, index) => ({ key: "c" + index, label: name, href: href("c" + index), selected: chosen === "c" + index, count: index + 1 });
  return { key, label, valueLabel: chosen ? names[Number(chosen.slice(1))] : null, options: [{ key: "", label: all, href: href(""), selected: !chosen }, ...names.map(option)], link };
}
function Page() {
  const [chosen, setChosen] = useState("");
  const open = (href) => { window.__opened.push(href); setChosen(new URLSearchParams(href.split("?")[1] ?? "").get("city") ?? ""); };
  const order = { key: "sort", label: "Порядок", valueLabel: "По названию", options: [{ key: "name", label: "По названию", href: "/universities", selected: true }, { key: "programs", label: "Больше программ", href: "/universities?sort=programs", selected: false }], link: null };
  return <>
    <FilterMenu menu={menuOf("city", "Город", "Все города", CITIES, chosen, { href: "/universities/country/CN?view=map", label: "Китай на карте" })} onOpen={open} />
    <FilterMenu menu={menuOf("level", "Уровень", "Все уровни", ["Бакалавриат", "Магистратура"], "", null)} onOpen={open} />
    <FilterMenu menu={order} kind="order" onOpen={open} />
  </>;
}
createRoot(document.getElementById("root")).render(<Page />);
document.documentElement.dataset.ready = "true";`;
// `onNavigate` вызывается у обычного нажатия, как у настоящей ссылки Next; переход отменяет сам компонент.
const LINK_STUB = `import { createElement } from "react";
export default function Link({ prefetch, scroll, onNavigate, onClick, ...props }) {
  return createElement("a", { ...props, onClick(event) { onClick?.(event); let stopped = false; onNavigate?.({ preventDefault() { stopped = true; } }); if (stopped || !onNavigate) event.preventDefault(); } });
}`;

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });

function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "universities-filter-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    let browser;
    try {
      const out = join(dir, "client.js");
      await build({
        stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" },
        outfile: out, bundle: true, format: "iife", platform: "browser", jsx: "automatic", tsconfig: root("tsconfig.json"),
        absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
        define: { "process.env.NODE_ENV": '"production"' },
        banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' },
        plugins: [{
          name: "universities-filter-test",
          setup(b) {
            b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
            b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_STUB, resolveDir: root(""), loader: "js" }));
          },
        }],
      });
      browser = await chromium.launch({ headless: true });
      cleanups.push(() => browser.close());
      return { browser, script: readFileSync(out, "utf8") };
    } catch (error) {
      await browser?.close();
      if (browserRequired) throw error;
      return { skip: `Chromium не запустился: ${error.message}` };
    }
  })();
  return kitPromise;
}

async function open(t) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const page = await kit.browser.newPage({ viewport: { width: 1280, height: 1200 } });
  cleanups.push(() => page.close());
  await page.route("http://localhost:4173/", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  await page.goto("http://localhost:4173/");
  await page.addScriptTag({ content: kit.script });
  await page.waitForSelector("html[data-ready=true] button");
  const city = page.getByTestId("filter-menu-city");
  return {
    page, city, menu: page.getByRole("dialog"), options: page.getByRole("dialog").getByRole("listitem"),
    opened: () => page.evaluate(() => window.__opened),
    focused: () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent),
    // Меню возвращает фокус на кнопку следующим тиком после закрытия.
    focusReturns: (name) => page.waitForFunction((label) => document.activeElement?.tagName === "BUTTON" && (document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent) === label, name, { timeout: 5000 }),
  };
}

test("нажатие на фильтр открывает варианты с числом вузов; вариант отбирает, выбранное видно на кнопке, крестик снимает", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.city.getByRole("button", { name: "Город" }).click();
  await view.menu.waitFor();
  assert.equal(await view.options.count(), CITIES.length + 1, "«Все города» и все варианты");
  assert.match(await view.options.nth(10).innerText(), /Шанхай\s*10/u);
  assert.equal(await view.menu.getByRole("link", { name: "Китай на карте" }).getAttribute("href"), "/universities/country/CN?view=map");
  await view.options.nth(10).getByRole("link").click();
  await view.menu.waitFor({ state: "detached" });
  assert.deepEqual(await view.opened(), ["/universities?city=c9"]);
  await view.city.getByRole("button", { name: "Город: Шанхай" }).waitFor();
  await view.city.getByRole("link", { name: "Убрать фильтр: Город: Шанхай" }).click();
  await view.city.getByRole("button", { name: "Город", exact: true }).waitFor();
  assert.deepEqual((await view.opened()).at(-1), "/universities");
  await view.focusReturns("Город"); // крестик исчез — фокус остался на кнопке фильтра, а не потерялся
});

test("в длинном списке есть поиск: Enter берёт первый найденный; выбранный вариант повторно ничего не открывает", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.city.getByRole("button", { name: "Город" }).click();
  await view.menu.getByRole("searchbox").fill("шанх");
  assert.equal(await view.options.count(), 1);
  await view.page.keyboard.press("Enter");
  await view.menu.waitFor({ state: "detached" });
  assert.deepEqual(await view.opened(), ["/universities?city=c9"]);
  const button = view.city.getByRole("button", { name: "Город: Шанхай" });
  await button.click();
  assert.equal(await view.menu.getByRole("searchbox").inputValue(), "", "прежний поиск не остаётся");
  await view.menu.getByRole("link", { name: /Шанхай/u }).click();
  await view.menu.waitFor({ state: "detached" });
  assert.equal((await view.opened()).length, 1, "тот же выбор — просто закрыть меню");
  await button.click();
  await view.menu.getByRole("searchbox").fill("такого нет");
  await view.menu.getByText("Такого варианта нет").waitFor();
  await view.page.keyboard.press("Enter");
  assert.equal((await view.opened()).length, 1);
});

test("клавиатура: стрелки ходят по вариантам по кругу, Esc закрывает и возвращает на кнопку; порядок — без крестика", async (t) => {
  const view = await open(t);
  if (!view) return;
  const level = view.page.getByTestId("filter-menu-level");
  await level.getByRole("button").focus();
  await view.page.keyboard.press("Enter");
  await view.menu.waitFor();
  assert.equal(await view.menu.getByRole("searchbox").count(), 0, "короткому списку поиск не нужен");
  assert.match(await view.focused(), /Все уровни/u);
  await view.page.keyboard.press("ArrowDown");
  assert.match(await view.focused(), /Бакалавриат/u);
  await view.page.keyboard.press("ArrowUp");
  await view.page.keyboard.press("ArrowUp");
  assert.match(await view.focused(), /Магистратура/u);
  await view.page.keyboard.press("Escape");
  await view.menu.waitFor({ state: "detached" });
  await view.focusReturns("Уровень");
  assert.deepEqual(await view.opened(), []);
  const order = view.page.getByTestId("filter-menu-sort");
  assert.equal(await order.getByRole("link").count(), 0);
  await order.getByRole("button", { name: "Порядок: По названию" }).click();
  await view.menu.getByRole("link", { name: "Больше программ" }).click();
  assert.deepEqual(await view.opened(), ["/universities?sort=programs"]);
});
