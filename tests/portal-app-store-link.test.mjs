import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { APPLE_APP_SITE_ASSOCIATION } from "../src/lib/app-links.ts";
import { APP_STORE_APP_ID, APP_STORE_URL, smartAppBannerForHost } from "../src/lib/portal/app-store.ts";
import * as consentGate from "../src/lib/portal/consent-gate.ts";
import * as portalI18n from "../src/lib/portal/i18n.ts";

// 29.11.2026: приложение «EVO Admissions» в App Store. Две вещи: тихая запись «Загрузите в App Store» (вход и «Профиль»)
// и баннер Safari «Открыть в приложении» (метатег `apple-itunes-app`) только на хосте кабинета студента.

const ROOT = new URL("..", import.meta.url).pathname;
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const require = createRequire(import.meta.url);
/** Код без комментариев: комментарии объясняют прежнее поведение (`next/image`, ссылка без страны), код его содержать не должен. */
const code = (path) => read(path).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, "");

/** Настоящий файл из src/, собранный TypeScript'ом в CJS; `boundary` подменяет только границы (next/*, картинки, стили). */
function compile(path, boundary) {
  const code = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const compiled = { exports: {} };
  const resolve = (id) => {
    const stub = boundary(id);
    if (stub !== undefined) return stub;
    if (id === "@/lib/portal/i18n") return portalI18n;
    if (id === "@/lib/portal/app-store") return appStoreModule;
    if (id === "@/lib/portal/consent-gate") return consentGate;
    return require(id);
  };
  new Function("require", "module", "exports", code)(resolve, compiled, compiled.exports);
  return compiled.exports;
}
const appStoreModule = { APP_STORE_APP_ID, APP_STORE_URL, smartAppBannerForHost };

/** Единственный файл значка в репозитории: официальный чёрный русский значок Apple (Marketing Tools, 29.11.2026). */
const BADGE_FILE = "download-on-the-app-store-black-ru.svg";
const BADGE_SHA256 = "27f35c64f2a984ecb4546982889d5514a46666b7aba55909d052e4036862e725";

const PORTAL = "app.evoadmissions.com";
const INVITE_PARAM = "a1B2".repeat(8); // выдуманное значение из 32 знаков base64url, как у личной ссылки регистрации

// --- Баннер Safari ------------------------------------------------------------------------------------------------

test("the Smart App Banner is for the student portal host only: never staff, local, look-alike or unknown hosts", () => {
  assert.deepEqual(smartAppBannerForHost(PORTAL), { appId: "6832879886" });
  for (const host of [
    "crm.evoadmissions.com", "localhost", "localhost:3000", "127.0.0.1:3000", "app.evoadmissions.com:3000",
    "app.evoadmissions.com.evil.example", "evil-app.evoadmissions.com", "evoadmissions.com", "www.evoadmissions.com",
    "evo-crm.72.62.119.112.sslip.io", "", null,
  ]) {
    assert.equal(smartAppBannerForHost(host), null, String(host));
    assert.equal(smartAppBannerForHost(host, `/apply?invite=${INVITE_PARAM}`), null, `${host}: a path never turns the banner on`);
  }
  // `app-argument` нет: приложение разбирает один адрес, личную ссылку регистрации (см. тест ниже).
  assert.deepEqual(Object.keys(smartAppBannerForHost(PORTAL)), ["appId"]);
});

test("/apply without invite= gets no banner (the app would only ask to paste a link); with invite= and everywhere else it stays", () => {
  for (const path of ["/apply", "/apply/", "/apply?edit=1", "/apply?invite=", "/apply?invite=%20", "/apply?utm=x&invite=", "/apply?other=1"]) {
    assert.equal(smartAppBannerForHost(PORTAL, path), null, path);
  }
  for (const path of [`/apply?invite=${INVITE_PARAM}`, `/apply/?invite=${INVITE_PARAM}`, `/apply?edit=1&invite=${INVITE_PARAM}`, "/apply/status", "/login", "/auth/forgot-password",
    "/portal", "/portal/profile", "/applyx", "/apply-now", "/other/apply", "/", null]) {
    assert.deepEqual(smartAppBannerForHost(PORTAL, path), { appId: "6832879886" }, String(path));
  }
  // Заголовок с путём ставит только прокси; layout читает его по имени, общему с «Конфиденциальностью».
  assert.equal(consentGate.CONSENT_GATE_PATH_HEADER, "x-evo-pathname");
  assert.match(read("src/proxy.ts"), /requestHeaders\.set\("x-evo-pathname", `\$\{request\.nextUrl\.pathname\}\$\{request\.nextUrl\.search\}`\.slice\(0, 600\)\);/u);
});

test("the App Store id is the one the app was submitted under (mobile/eas.json) and the link names the storefront", () => {
  const ascAppId = JSON.parse(read("mobile/eas.json")).submit.production.ios.ascAppId;
  assert.equal(APP_STORE_APP_ID, ascAppId);
  // Без страны (`apps.apple.com/app/id…`) Apple отправляет не-iPhone в магазин США, где приложения нет: 404 (проверено 29.11.2026).
  assert.equal(APP_STORE_URL, "https://apps.apple.com/kg/app/id6832879886");
  assert.match(APP_STORE_URL, /^https:\/\/apps\.apple\.com\/kg\/app\/id\d+$/u);
  assert.doesNotMatch(code("src/lib/portal/app-store.ts") + read("public/brand/app-store/README.md"), /apps\.apple\.com\/app\/id/u);
});

test("app-argument stays out: the app opens exactly one web address, the personal invite link", () => {
  const components = APPLE_APP_SITE_ASSOCIATION.applinks.details.flatMap((detail) => detail.components);
  assert.equal(components.length, 1);
  assert.equal(components[0]["/"], "/apply");
  assert.deepEqual(components[0]["?"], { invite: "?*" });
  const invite = read("mobile/src/features/registration/invite-link.ts");
  assert.match(invite, /INVITE_WEB_HOST = "app\.evoadmissions\.com"/u);
  assert.match(invite, /path\.replace\(\/\\\/\+\$\/, ""\) !== "\/apply"/u, "any other page gives no token");
  for (const path of ["src/app/layout.tsx", "src/lib/portal/app-store.ts"]) {
    assert.doesNotMatch(read(path).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, ""), /appArgument|app-argument/u, path);
  }
});

test("the root layout asks the one rule for the host and the path and adds the itunes metadata only when it answers", async () => {
  const source = read("src/app/layout.tsx");
  assert.doesNotMatch(source, /export const metadata/u, "metadata is built per request now");
  assert.match(source, /const requestHeaders = await headers\(\);\n\s+const itunes = smartAppBannerForHost\(requestHeaders\.get\("host"\), requestHeaders\.get\(CONSENT_GATE_PATH_HEADER\)\);/u);
  assert.match(source, /\.\.\.\(itunes \? \{ itunes \} : \{\}\),/u);

  // Настоящая generateMetadata настоящего layout: подменены только next/headers, стили и словарь локали.
  const layout = (headers) => compile("src/app/layout.tsx", (id) => {
    if (id === "next/headers") return { headers: async () => new Headers(headers) };
    if (id.endsWith(".css")) return {};
    if (id === "@/lib/i18n") return { getLocale: async () => "ru" };
    if (id === "@/lib/theme-server") return { readRequestTheme: async () => "light" };
    return undefined;
  });
  const metadata = (host, path) => layout({ ...(host === null ? {} : { host }), ...(path === null ? {} : { "x-evo-pathname": path }) }).generateMetadata();
  for (const path of ["/login", `/apply?invite=${INVITE_PARAM}`, "/portal/profile", null]) {
    assert.deepEqual((await metadata(PORTAL, path)).itunes, { appId: "6832879886" }, `portal ${path}`);
  }
  for (const path of ["/apply", "/apply?edit=1", "/apply?invite="]) {
    assert.equal(Object.hasOwn(await metadata(PORTAL, path), "itunes"), false, `portal ${path}: no invite, no banner`);
  }
  for (const host of ["crm.evoadmissions.com", "localhost:3000", "app.evoadmissions.com.evil.example", null]) {
    for (const path of ["/login", `/apply?invite=${INVITE_PARAM}`, null]) {
      const result = await metadata(host, path);
      assert.equal(Object.hasOwn(result, "itunes"), false, `${host} ${path}: staff and unknown hosts keep the old markup`);
      assert.deepEqual(result.title, { default: "EVO Admissions CRM", template: "%s | EVO Admissions CRM" });
    }
  }
});

test("no other page or layout sets the banner: it is not duplicated and no custom pop-up card imitates it", () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(ROOT, path)).isDirectory()) walk(path);
      else if (/\.(?:ts|tsx)$/u.test(name)) files.push(path);
    }
  };
  walk("src");
  assert.deepEqual(files.filter((path) => /itunes/iu.test(read(path))).sort(), ["src/app/layout.tsx", "src/lib/portal/app-store.ts"]);
  // Значок стоит на двух страницах: на входе и в «Профиле». В меню, на «Главной» и в анкете его нет.
  assert.deepEqual(
    files.filter((path) => /^import \{ AppStoreBadge \} from /mu.test(read(path))).sort(),
    ["src/app/(portal)/portal/profile/page.tsx", "src/app/login/page.tsx"],
  );
});

// --- Значок и ссылка ----------------------------------------------------------------------------------------------

const badge = () => compile("src/components/AppStoreBadge.tsx", (id) => {
  if (id.endsWith(BADGE_FILE)) return { default: { src: "/media/black-ru.svg", width: 120, height: 40 } };
  return undefined;
}).AppStoreBadge;

function tag(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "gu"))].map((match) => Object.fromEntries(
    [...match[1].matchAll(/([a-z-]+)="([^"]*)"/gu)].map((attribute) => [attribute[1], attribute[2].replaceAll("&quot;", '"').replaceAll("&#x27;", "'")]),
  ));
}

test("the badge links to the exact App Store address in a new tab with noopener, and names the action in every portal language", () => {
  const AppStoreBadge = badge();
  for (const locale of ["ru", "ky", "en"]) {
    const html = renderToStaticMarkup(createElement(AppStoreBadge, { locale }));
    const [link] = tag(html, "a");
    assert.equal(link.href, "https://apps.apple.com/kg/app/id6832879886");
    assert.equal(link.target, "_blank");
    assert.ok(link.rel.split(" ").includes("noopener"), `${locale}: rel has noopener`);
    assert.ok(link.rel.split(" ").includes("noreferrer"), `${locale}: rel has noreferrer`);
    // Имя ссылки — готовая строка словаря; `en` кабинета читается как русский.
    assert.equal(link["aria-label"], portalI18n.getPortalStrings("appStore", locale).linkLabel);
    assert.equal(link["data-testid"], "app-store-link");
    // Картинка — украшение: имя даёт ссылка, диктор не читает значок второй раз.
    assert.ok(tag(html, "img").every((image) => image.alt === ""), `${locale}: the image is decorative`);
  }
  // Имя начинается словами со значка («Загрузите в App Store») на обоих языках: видимый текст входит в имя (WCAG 2.5.3).
  assert.equal(portalI18n.getPortalStrings("appStore", "ru").linkLabel, "Загрузите в App Store: приложение EVO для iPhone (в новой вкладке)");
  assert.equal(portalI18n.getPortalStrings("appStore", "ky").linkLabel, "Загрузите в App Store: iPhone үчүн EVO колдонмосун жүктөп алуу (жаңы өтмөктө)");
  assert.equal(portalI18n.getPortalStrings("appStore", "en"), portalI18n.PORTAL_DICTIONARIES.appStore.ru);
});

test("one black Apple badge in every language and theme, drawn by a plain <img> of fixed size, with nothing that changes it", () => {
  const AppStoreBadge = badge();
  for (const locale of ["ru", "ky", "en"]) {
    const images = tag(renderToStaticMarkup(createElement(AppStoreBadge, { locale })), "img");
    assert.equal(images.length, 1, `${locale}: one badge per layout (Apple)`);
    assert.equal(images[0].src, "/media/black-ru.svg", `${locale}: Russian art for ru, ky and en`);
    // 44 px не меньше 40 px, которые требует Apple, и равно размеру касания; ширина по пропорциям файла. Размер задан в
    // самом компоненте: ни одна таблица стилей его не изменит.
    assert.equal(images[0].style, "height:44px;width:auto");
    assert.deepEqual([images[0].width, images[0].height, images[0].loading, images[0].decoding], ["120", "40", "lazy", "async"]);
  }
  const source = read("src/components/AppStoreBadge.tsx");
  // Серверный компонент без `next/image`: тот тянул чанк JS (около 31 КБ) и на вход сотрудников, где значка нет.
  assert.doesNotMatch(code("src/components/AppStoreBadge.tsx"), /next\/image|["']use client["']/u);
  assert.match(source, /\{\/\* eslint-disable-next-line @next\/next\/no-img-element -- [^*]+\*\/\}\n\s+<img\n/u);
  assert.match(source, /src=\{blackBadge\.src\}/u);
  assert.deepEqual([...source.matchAll(/public\/brand\/app-store\/([a-z-]+\.svg)"/gu)].map((match) => match[1]), [BADGE_FILE]);
  assert.doesNotMatch(code("src/components/AppStoreBadge.tsx"), /themed|white|dark/u, "no dark-theme variant: the grey frame of the black badge holds it on a dark card");
  // Apple: значок нельзя менять, наклонять и оживлять. В разметке нет ничего такого, а ни одна таблица стилей его не знает.
  const markup = renderToStaticMarkup(createElement(AppStoreBadge, { locale: "ru" }));
  assert.deepEqual([...new Set([...markup.matchAll(/style="([^"]*)"/gu)].map((match) => match[1]))].sort(),
    ["display:inline-flex;flex-shrink:0;border-radius:8px", "height:44px;width:auto"], "geometry only");
  assert.doesNotMatch(markup, /filter|opacity|rotate|transform|animat|shadow|transition|class=/u);
  for (const css of ["src/app/(portal)/portal.css", "src/app/globals.css"]) {
    assert.doesNotMatch(read(css), /evo-appstore|apple-badge|app-store-link/u, `${css}: no rule touches the badge`);
  }
});

test("the badge file is Apple's own artwork, byte for byte, the only one in the repository, with the source written down", () => {
  assert.deepEqual(readdirSync(join(ROOT, "public/brand/app-store")).sort(), [BADGE_FILE, "README.md"].sort(), "no unused or redrawn variants");
  const bytes = readFileSync(join(ROOT, "public/brand/app-store", BADGE_FILE));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), BADGE_SHA256, `${BADGE_FILE} was changed or redrawn`);
  const svg = bytes.toString("utf8");
  assert.match(svg, /^<svg id="livetype" xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="119\.66407" height="40" viewBox="0 0 119\.66407 40">/u);
  assert.deepEqual([...new Set(svg.match(/<[a-zA-Z]+/gu))].sort(), ["<g", "<path", "<svg", "<title"], "vector paths only");
  assert.doesNotMatch(svg, /script|href|url\(|on[a-z]+=|javascript:/iu);
  assert.match(svg, /Download_on_the_App_Store_Badge_RU_RGB_blk/u);
  const note = read("public/brand/app-store/README.md");
  assert.match(note, /toolbox\.marketingtools\.apple\.com\/api\/v2\/badges\/download-on-the-app-store\/black\/ru-ru/u);
  assert.match(note, /29\.11\.2026/u);
  assert.match(note, /developer\.apple\.com\/app-store\/marketing\/guidelines/u);
});

test("an anonymous visitor can load the badge: the file is a hashed /_next/static asset, which the proxy never intercepts", () => {
  assert.match(read("src/proxy.ts"), /matcher: \["\/\(\(\?!_next\/static\|_next\/image\|favicon\.ico\)\.\*\)"\]/u);
  assert.match(read("src/components/AppStoreBadge.tsx"), /^import blackBadge from "\.\.\/\.\.\/public\/brand\/app-store\//mu, "a module import, like EvoLogo");
});

// --- Тексты -------------------------------------------------------------------------------------------------------

test("the app-store strings exist in both portal languages, say nothing about Android or signing up, and promise no availability", () => {
  const { ru, ky } = portalI18n.PORTAL_DICTIONARIES.appStore;
  assert.deepEqual(Object.keys(ky).sort(), Object.keys(ru).sort());
  assert.deepEqual(Object.keys(ru).sort(), ["credit", "heading", "hint", "linkLabel"]);
  for (const dictionary of [ru, ky]) {
    for (const [key, value] of Object.entries(dictionary)) {
      assert.equal(typeof value, "string", key);
      assert.notEqual(value.trim(), "", key);
      assert.doesNotMatch(value, /android|андроид/iu, `${key}: the Android app is not released`);
      assert.doesNotMatch(value, /скоро|жакында|везде|всех стран|бесплатно/iu, `${key}: no promises`);
      // Юридическая строка Apple говорит «зарегистрированные знаки»: приглашения «зарегистрироваться» ищем в остальных текстах.
      if (key !== "credit") assert.doesNotMatch(value, /регистр|катталуу|каттал/iu, `${key}: the app is for people who already have an EVO account`);
    }
    assert.match(dictionary.heading, /iPhone/u);
  }
  assert.equal(ru.heading, "Приложение EVO для iPhone");
  assert.equal(ru.hint, "Входите с логином и паролем кабинета.");
});

test("the Apple credit line names every Apple mark in the text and is pinned whole, with no-break spaces", () => {
  const { ru, ky } = portalI18n.PORTAL_DICTIONARIES.appStore;
  // «Apple Inc.», «App Store» и тире связаны неразрывными пробелами (U+00A0): строка не рвётся посреди названия.
  assert.equal(ru.credit,
    "Apple, логотип Apple и iPhone — товарные знаки Apple Inc., зарегистрированные в США и других странах. "
    + "App Store — знак обслуживания Apple Inc., зарегистрированный в США и других странах.");
  assert.equal(ky.credit,
    "Apple, Apple логотиби жана iPhone — Apple Inc. товардык белгилери. App Store — Apple Inc. тейлөө белгиси.");
  for (const credit of [ru.credit, ky.credit]) {
    for (const mark of ["Apple", "iPhone", "App Store"]) assert.ok(credit.includes(mark), mark);
    assert.equal((credit.match(/ /gu) ?? []).length, 5);
  }
  // Строка одна, в «Профиле»; на входе её нет (там нет юридических пометок, и она шумела бы).
  assert.match(read("src/app/(portal)/portal/profile/page.tsx"), /<p className="pt-app-credit">\{appStoreStrings\.credit\}<\/p>/u);
  assert.doesNotMatch(read("src/app/login/page.tsx"), /credit|товарные знаки/u);
});

test("Android is not mentioned anywhere this change touches", () => {
  for (const path of [
    "src/components/AppStoreBadge.tsx", "src/lib/portal/app-store.ts", "public/brand/app-store/README.md", "src/app/layout.tsx",
    "src/app/login/page.tsx", "src/app/(portal)/portal/profile/page.tsx",
  ]) {
    assert.doesNotMatch(read(path), /android|андроид/iu, path);
  }
  const profile = read("src/app/(portal)/portal/profile/page.tsx");
  const login = read("src/app/login/page.tsx");
  assert.doesNotMatch(profile + login, /регистрируйтесь|зарегистрируйтесь/iu);
});

// --- Где стоит ----------------------------------------------------------------------------------------------------

test("sign-in: one quiet row under the student form, outside the card, never for staff, whose markup stays exactly as before", () => {
  const login = read("src/app/login/page.tsx");
  assert.equal((login.match(/<AppStoreBadge\b/gu) ?? []).length, 1);
  assert.match(login, /\{audience !== "staff" && \(\n\s+<div className="relative z-10 flex w-full max-w-\[440px\] items-center justify-between gap-4">\n\s+<p className="min-w-0 text-sm leading-5 text-fg-2">\{appStore\.heading\}<\/p>\n\s+<AppStoreBadge locale=\{locale\} \/>/u);
  // Для сотрудников класс колонки прежний слово в слово; `flex-col` и промежуток есть только у строки под карточкой.
  assert.match(login, /className=\{audience === "staff" \? "flex flex-1 items-center justify-center py-8 sm:py-12" : "flex flex-1 flex-col items-center justify-center gap-4 py-8 sm:py-12"\}/u);
  // Строка после карточки: ни одного значка внутри формы и до ссылки «Вход для сотрудников».
  assert.ok(login.indexOf("{audienceCopy.otherSignIn}") < login.indexOf("<AppStoreBadge"));
  assert.ok(login.indexOf("<LoginForm") < login.indexOf("<AppStoreBadge"));
});

test("cabinet: one card in the profile between Password and Privacy, with the credit line; no entry in the menu or on Home", () => {
  const page = read("src/app/(portal)/portal/profile/page.tsx");
  assert.equal((page.match(/<AppStoreBadge\b/gu) ?? []).length, 1);
  assert.match(page, /<AppStoreBadge locale=\{locale\} \/>/u);
  assert.match(page, /<ProfileIcon name="app" \/>\n\s+\{appStoreStrings\.heading\}/u);
  assert.match(page, /<p className="pt-app-credit">\{appStoreStrings\.credit\}<\/p>/u);
  const password = page.indexOf('aria-labelledby="portal-profile-password"');
  const app = page.indexOf('aria-labelledby="portal-profile-app"');
  const privacy = page.indexOf('aria-labelledby="portal-profile-privacy"');
  assert.ok(password > 0 && password < app && app < privacy, "Password, then the app card, then Privacy (account deletion stays last)");
  for (const path of ["src/components/portal/Shell.tsx", "src/components/portal/home/HomeView.tsx", "src/components/portal/RailFooter.tsx"]) {
    assert.doesNotMatch(read(path), /AppStoreBadge|app-store|apps\.apple\.com/u, path);
  }
  assert.match(read("src/components/portal/profile/ProfileIcon.tsx"), /\n {2}app: "M7 2\.5h6a1\.5/u);
});
