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
import * as portalI18n from "../src/lib/portal/i18n.ts";

// 29.11.2026: приложение «EVO Admissions» в App Store. Две вещи: тихая запись «Загрузите в App Store» (вход и «Профиль»)
// и баннер Safari «Открыть в приложении» (метатег `apple-itunes-app`) только на хосте кабинета студента.

const ROOT = new URL("..", import.meta.url).pathname;
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const require = createRequire(import.meta.url);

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
    return require(id);
  };
  new Function("require", "module", "exports", code)(resolve, compiled, compiled.exports);
  return compiled.exports;
}
const appStoreModule = { APP_STORE_APP_ID, APP_STORE_URL, smartAppBannerForHost };

const BADGES = {
  "download-on-the-app-store-black-ru.svg": "27f35c64f2a984ecb4546982889d5514a46666b7aba55909d052e4036862e725",
  "download-on-the-app-store-white-ru.svg": "3dc87b9b0f7e6fc5c286688578428ac8fbd9fa2385634b40f6881fa9437a558f",
  "download-on-the-app-store-black-en.svg": "a26fc5b38380272c92e9019a2eb8b45542a66814b3e2b203772db8904b9fb99f",
  "download-on-the-app-store-white-en.svg": "056de2f81ff61b778a0c192dbb098f9b0416e7e8f79b119e43d11248155e597f",
};

// --- Баннер Safari ------------------------------------------------------------------------------------------------

test("the Smart App Banner is for the student portal host only: never staff, local, look-alike or unknown hosts", () => {
  assert.deepEqual(smartAppBannerForHost("app.evoadmissions.com"), { appId: "6832879886" });
  for (const host of [
    "crm.evoadmissions.com", "localhost", "localhost:3000", "127.0.0.1:3000", "app.evoadmissions.com:3000",
    "app.evoadmissions.com.evil.example", "evil-app.evoadmissions.com", "evoadmissions.com", "www.evoadmissions.com",
    "evo-crm.72.62.119.112.sslip.io", "", null,
  ]) {
    assert.equal(smartAppBannerForHost(host), null, String(host));
  }
  // `app-argument` нет: приложение разбирает один адрес, личную ссылку регистрации (см. тест ниже).
  assert.deepEqual(Object.keys(smartAppBannerForHost("app.evoadmissions.com")), ["appId"]);
});

test("the App Store id is the one the app was submitted under (mobile/eas.json) and the link has no storefront", () => {
  const ascAppId = JSON.parse(read("mobile/eas.json")).submit.production.ios.ascAppId;
  assert.equal(APP_STORE_APP_ID, ascAppId);
  assert.equal(APP_STORE_URL, "https://apps.apple.com/app/id6832879886");
  assert.doesNotMatch(APP_STORE_URL, /apps\.apple\.com\/[a-z]{2}\//u, "no country in the link: Apple routes the visitor to their own store");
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

test("the root layout asks the one rule for the host and adds the itunes metadata only when it answers", async () => {
  const source = read("src/app/layout.tsx");
  assert.doesNotMatch(source, /export const metadata/u, "metadata is built per request now");
  assert.match(source, /const itunes = smartAppBannerForHost\(\(await headers\(\)\)\.get\("host"\)\);/u);
  assert.match(source, /\.\.\.\(itunes \? \{ itunes \} : \{\}\),/u);

  // Настоящая generateMetadata настоящего layout: подменены только next/headers, стили и словарь локали.
  const layout = (host) => compile("src/app/layout.tsx", (id) => {
    if (id === "next/headers") return { headers: async () => new Headers(host === null ? {} : { host }) };
    if (id.endsWith(".css")) return {};
    if (id === "@/lib/i18n") return { getLocale: async () => "ru" };
    if (id === "@/lib/theme-server") return { readRequestTheme: async () => "light" };
    return undefined;
  });
  const portal = await layout("app.evoadmissions.com").generateMetadata();
  assert.deepEqual(portal.itunes, { appId: "6832879886" });
  for (const host of ["crm.evoadmissions.com", "localhost:3000", "app.evoadmissions.com.evil.example", null]) {
    const metadata = await layout(host).generateMetadata();
    assert.equal(Object.hasOwn(metadata, "itunes"), false, `${host}: staff and unknown hosts keep the old markup`);
    assert.deepEqual(metadata.title, { default: "EVO Admissions CRM", template: "%s | EVO Admissions CRM" });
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

const imageStub = ({ src, ...props }) => createElement("img", { ...props, src: src.src });
const badge = () => compile("src/components/AppStoreBadge.tsx", (id) => {
  if (id === "next/image") return { default: imageStub };
  if (id.endsWith("download-on-the-app-store-black-ru.svg")) return { default: { src: "/media/black-ru.svg", width: 120, height: 40 } };
  if (id.endsWith("download-on-the-app-store-white-ru.svg")) return { default: { src: "/media/white-ru.svg", width: 120, height: 40 } };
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
    assert.equal(link.href, "https://apps.apple.com/app/id6832879886");
    assert.equal(link.target, "_blank");
    assert.ok(link.rel.split(" ").includes("noopener"), `${locale}: rel has noopener`);
    assert.ok(link.rel.split(" ").includes("noreferrer"), `${locale}: rel has noreferrer`);
    // Имя ссылки — готовая строка словаря; `en` кабинета читается как русский.
    assert.equal(link["aria-label"], portalI18n.getPortalStrings("appStore", locale).linkLabel);
    assert.equal(link["data-testid"], "app-store-link");
    // Картинки — украшение: имя даёт ссылка, диктор не читает значок второй раз.
    assert.ok(tag(html, "img").every((image) => image.alt === ""), `${locale}: images are decorative`);
  }
  const ru = portalI18n.getPortalStrings("appStore", "ru").linkLabel;
  assert.ok(ru.startsWith("Загрузите в App Store"), "the name starts with the words on the badge (WCAG 2.5.3)");
  assert.match(ru, /\(в новой вкладке\)$/u);
  assert.match(portalI18n.getPortalStrings("appStore", "ky").linkLabel, /^App Store: .*\(жаңы өтмөктө\)$/u);
  assert.equal(portalI18n.getPortalStrings("appStore", "en"), portalI18n.PORTAL_DICTIONARIES.appStore.ru);
});

test("the badge art is the Apple files as they are: Russian for ru, ky and en, black always, white only for the dark theme", () => {
  const AppStoreBadge = badge();
  for (const locale of ["ru", "ky", "en"]) {
    const login = tag(renderToStaticMarkup(createElement(AppStoreBadge, { locale })), "img");
    assert.deepEqual(login.map((image) => image.src), ["/media/black-ru.svg"], `${locale}: the sign-in page is light only, so one black badge`);
    const cabinet = tag(renderToStaticMarkup(createElement(AppStoreBadge, { locale, themed: true })), "img");
    assert.deepEqual(cabinet.map((image) => image.src), ["/media/black-ru.svg", "/media/white-ru.svg"]);
    assert.match(cabinet[0].class, /\bevo-appstore-art-light\b/u);
    assert.match(cabinet[1].class, /\bevo-appstore-art-dark\b/u);
    for (const image of cabinet) {
      // 44 px не меньше 40 px, которые требует Apple, и равно размеру касания; ширина по пропорциям файла. Размер задан в
      // самом компоненте: ни одна таблица стилей его не изменит.
      assert.equal(image.style, "height:44px;width:auto");
    }
  }
  const source = read("src/components/AppStoreBadge.tsx");
  assert.deepEqual([...source.matchAll(/public\/brand\/app-store\/([a-z-]+\.svg)"/gu)].map((match) => match[1]).sort(),
    ["download-on-the-app-store-black-ru.svg", "download-on-the-app-store-white-ru.svg"]);
  // Apple: значок нельзя менять, наклонять и оживлять. В разметке, в классах и в правилах portal.css нет ничего такого.
  const markup = renderToStaticMarkup(createElement(AppStoreBadge, { locale: "ru", themed: true }));
  assert.deepEqual([...new Set([...markup.matchAll(/style="([^"]*)"/gu)].map((match) => match[1]))].sort(),
    ["display:inline-flex;flex-shrink:0;border-radius:8px", "height:44px;width:auto"], "geometry only");
  assert.doesNotMatch(markup, /filter|opacity|rotate|transform|animat|shadow|transition/u);
  const css = read("src/app/(portal)/portal.css");
  const rules = [...css.matchAll(/(?:^|\n)((?::root\[data-theme="dark"\] )?\.evo-appstore[^{]*)\{([^}]*)\}/gu)];
  assert.equal(rules.length, 3, "three small rules: the dark art is hidden by default, the theme swaps which one shows");
  for (const [, selector, body] of rules) {
    assert.deepEqual(body.match(/[a-z-]+(?=:)/gu), ["display"], `${selector.trim()} only switches display`);
  }
  assert.doesNotMatch(css.slice(css.indexOf("Значок — официальный файл Apple")), /\.evo-appstore[^{]*:(?:hover|active)/u);
});

test("the badge files are Apple's own artwork, byte for byte, with only vector paths inside and the source written down", () => {
  for (const [name, sha256] of Object.entries(BADGES)) {
    const bytes = readFileSync(join(ROOT, "public/brand/app-store", name));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, `${name} was changed or redrawn`);
    const svg = bytes.toString("utf8");
    assert.match(svg, /^<svg id="livetype" xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="119\.66407" height="40" viewBox="0 0 119\.66407 40">/u);
    assert.deepEqual([...new Set(svg.match(/<[a-zA-Z]+/gu))].sort(), ["<g", "<path", "<svg", "<title"], `${name}: vector paths only`);
    assert.doesNotMatch(svg, /script|href|url\(|on[a-z]+=|javascript:/iu);
    assert.match(svg, new RegExp(`Download_on_the_App_Store_Badge_(?:RU|US-UK)_RGB_(?:blk|wht)`, "u"));
  }
  const note = read("public/brand/app-store/README.md");
  assert.match(note, /toolbox\.marketingtools\.apple\.com\/api\/v2\/badges\/download-on-the-app-store/u);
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
      assert.doesNotMatch(value, /регистр|катталуу|каттал/iu, `${key}: the app is for people who already have an EVO account`);
      assert.doesNotMatch(value, /скоро|жакында|везде|всех стран|бесплатно/iu, `${key}: no promises`);
    }
    assert.match(dictionary.heading, /iPhone/u);
    // «Apple Inc.», «App Store» и тире связаны неразрывными пробелами: строка не рвётся посреди названия.
    assert.match(dictionary.credit, /Apple\u00a0Inc\./u);
    assert.match(dictionary.credit, /App\u00a0Store\u00a0— /u);
  }
  assert.equal(ru.heading, "Приложение EVO для iPhone");
  assert.equal(ru.hint, "Входите с логином и паролем кабинета.");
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

test("sign-in: one quiet row under the student form, outside the card, never for staff; the badge is the plain light one", () => {
  const login = read("src/app/login/page.tsx");
  assert.equal((login.match(/<AppStoreBadge\b/gu) ?? []).length, 1);
  assert.match(login, /\{audience !== "staff" && \(\n\s+<div className="relative z-10 flex w-full max-w-\[440px\] items-center justify-between gap-4">\n\s+<p className="min-w-0 text-sm leading-5 text-fg-2">\{appStore\.heading\}<\/p>\n\s+<AppStoreBadge locale=\{locale\} \/>/u);
  assert.doesNotMatch(login, /<AppStoreBadge[^>]*themed/u, "the sign-in page is light only");
  // Строка после карточки: ни одного значка внутри формы и до ссылки «Вход для сотрудников».
  assert.ok(login.indexOf("{audienceCopy.otherSignIn}") < login.indexOf("<AppStoreBadge"));
  assert.ok(login.indexOf("<LoginForm") < login.indexOf("<AppStoreBadge"));
});

test("cabinet: one card in the profile between Password and Privacy, with the credit line; no entry in the menu or on Home", () => {
  const page = read("src/app/(portal)/portal/profile/page.tsx");
  assert.equal((page.match(/<AppStoreBadge\b/gu) ?? []).length, 1);
  assert.match(page, /<AppStoreBadge locale=\{locale\} themed \/>/u);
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
