import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import * as catalog from "../src/lib/platform-university-catalog.ts";
import * as cscaLib from "../src/lib/portal/csca.ts";
import * as cscaOverviewLib from "../src/lib/portal/csca-overview.ts";
import * as portalI18n from "../src/lib/portal/i18n.ts";

/**
 * Подписей у фото нет (решение владельца 07.12.2026: «убрать полностью»): ни кнопки «©», ни панели с автором, источником и
 * лицензией, ни строки «Фото: …», ни ссылки «официальный сайт» у фото вузов. Автор, источник и лицензия остаются в данных
 * (библиотека фото вузов, индекс мест, манифест CSCA), на экран они не попадают. Права защищаются снятием фото по просьбе
 * правообладателя (AGENTS.md, «После публикации фото…»), а не подписью. Проверяется отрисовка настоящих компонентов
 * портала: фото на месте, подписи нет, у фото с лицензией CC BY-SA и автором в данных тоже.
 */

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const nodeRequire = createRequire(import.meta.url);

/**
 * Настоящий компонент из src/, собранный TypeScript'ом в CJS. `modules` подменяет только то, что не рисует фото: ссылки Next,
 * серверные действия, серверные адреса и сами данные (ключ - путь от src/ без расширения). Всё остальное собирается из файлов.
 */
function component(file, modules) {
  const cache = new Map();
  const load = (path) => {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const require = (id) => {
      const key = id.startsWith("@/") ? id.slice(2) : id.startsWith(".") ? relative(SRC, resolve(dirname(path), id)) : null;
      if (key === null) return nodeRequire(id);
      if (key in modules) return modules[key];
      for (const extension of [".tsx", ".ts"]) {
        if (existsSync(join(SRC, key + extension))) return load(join(SRC, key + extension));
      }
      throw new Error(`unplanned import ${id} from ${path}`);
    };
    new Function("require", "module", "exports", code)(require, compiled, compiled.exports);
    return compiled.exports;
  };
  return load(join(SRC, file));
}

const link = { IntentPrefetchLink: ({ href, children }) => createElement("a", { href }, children) };
const universities = portalI18n.getPortalStrings("universities", "ru");
const STORAGE = "https://storage.example/portal-university-photos";

/** Текст страницы глазами студента: без тегов и без скрытых для глаза подписей. */
const visible = (html) => html.replace(/<span class="pt-sr-only">[^<]*<\/span>/gu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");

/** Нет кнопки «©», строки «Фото: …», имён источников и лицензий; и ни одно значение автора и лицензии из данных не попало в разметку. */
function assertNoCreditText(html, label, fromData = []) {
  assert.doesNotMatch(html, /©|pt-photo-rights/u, `${label}: no © button`);
  assert.doesNotMatch(visible(html), /Фото:|Сүрөт:|Автор и лицензия|официальный сайт|CC BY|Pexels|Unsplash|Wikimedia/u, `${label}: no credit text`);
  for (const text of fromData) assert.ok(!html.includes(text), `${label}: «${text}» from the data stays off the screen`);
}

/** У блока с фото нет раскрывающейся панели и подписи под снимком (там раньше стояла панель по «©»). */
function assertNoCreditPanel(html, label) {
  assert.doesNotMatch(html, /<details|<summary|<figcaption/u, `${label}: no panel or caption`);
}

const assertNoCredit = (html, label, fromData) => {
  assertNoCreditText(html, label, fromData);
  assertNoCreditPanel(html, label);
};

const images = (html) => [...html.matchAll(/<img [^>]*>/gu)].map((match) => match[0]);

// Фото вуза с лицензией, при которой автора надо было называть (CC BY-SA 4.0): оно по-прежнему в библиотеке, но не на экране.
const FREE_PHOTO_KEY = "ucsi";
const FREE_PHOTO = catalog.UNIVERSITY_PHOTOS[FREE_PHOTO_KEY];
const CREDIT_IN_DATA = [FREE_PHOTO.author, FREE_PHOTO.license];

test("the library keeps the author and licence of the photo used below, so the checks have something to hide", () => {
  assert.equal(FREE_PHOTO.license, "CC BY-SA 4.0");
  assert.ok(FREE_PHOTO.author && FREE_PHOTO.sourceUrl && FREE_PHOTO.caption);
});

test("a university card shows its photo and no credit, with or without the favourite heart", () => {
  const { UniversityTile } = component("components/portal/universities/UniversityTile.tsx", {
    "components/IntentPrefetchLink": link,
    "components/portal/universities/FavoriteToggle": { FavoriteToggle: () => createElement("button", { type: "button" }, "♡") },
  });
  const model = (favored) => ({
    id: "sunway", name: "Sunway University", href: "/portal/universities/sunway", place: "Куала-Лумпур · Малайзия",
    levels: ["Бакалавриат"], favored,
    photo: { src: `${STORAGE}/sunway.jpg`, srcSet: null, alt: FREE_PHOTO.caption },
  });
  for (const favored of [false, null]) {
    const html = renderToStaticMarkup(createElement(UniversityTile, { model: model(favored), strings: universities }));
    const [photo, ...rest] = images(html);
    assert.equal(rest.length, 0, "one photo");
    assert.match(photo, new RegExp(`src="${STORAGE}/sunway\\.jpg"`, "u"));
    assert.match(photo, new RegExp(`alt="${FREE_PHOTO.caption}"`, "u"), "the photo keeps its description for screen readers");
    assert.match(visible(html), /Sunway University/u);
    assertNoCredit(html, `card, favourite ${favored}`, CREDIT_IN_DATA);
  }
  const bare = renderToStaticMarkup(createElement(UniversityTile, { model: { ...model(null), photo: null }, strings: universities }));
  assert.equal(images(bare).length, 0);
  assert.match(visible(bare), new RegExp(universities.photoMissing, "u"), "no photo: the honest placeholder, as before");
});

test("country cards, city cards and the place header show their photos and no credit", () => {
  const { CountryCards, CityCards, PlaceHero } = component("components/portal/universities/Places.tsx", {
    "components/IntentPrefetchLink": link,
    "lib/portal/i18n": portalI18n,
  });
  const photo = { src: `${STORAGE}/geography/cities/cn-shanghai-41b1eb070bbd.jpg`, srcSet: null, width: 2000, height: 1200 };
  const countries = renderToStaticMarkup(createElement(CountryCards, {
    countries: [
      { code: "CN", name: "Китай", href: "/portal/universities/country/cn", counts: "47 университетов", photo },
      { code: "IT", name: "Италия", href: "/portal/universities/country/it", counts: "3 университета", photo: null },
    ],
    label: "Страны",
  }));
  assert.equal(images(countries).length, 1, "the country without a photo gets no image");
  const cities = renderToStaticMarkup(createElement(CityCards, {
    cities: [{ key: "shanghai", name: "Шанхай", href: "/portal/universities/country/cn/shanghai", count: "5 университетов", summary: "Крупнейший город.", fact: "Порт.", photo }],
    strings: universities,
    label: "Города",
  }));
  assert.equal(images(cities).length, 1);
  const hero = renderToStaticMarkup(createElement(PlaceHero, { title: "Шанхай", counts: "5 университетов", photo }));
  assert.equal(images(hero).length, 1);
  assert.match(visible(hero), /Шанхай/u);
  for (const [name, html] of [["countries", countries], ["cities", cities], ["place header", hero]]) {
    assert.ok(html.includes(`src="${photo.src}"`), `${name}: the place photo`);
    assertNoCredit(html, name);
  }
});

test("the university page header shows the photo and no credit; a university without a photo has no header photo", () => {
  const { PhotoFigure } = component("components/portal/universities/PhotoFigure.tsx", {
    "lib/platform-university-catalog": catalog,
    // Адрес фото собирает сервер (server-only), здесь подставлен фиксированный; сама подпись от него не зависит.
    "lib/university-photo-url": {
      managedUniversityPhotoUrl: (key) => (key === null ? null : `${STORAGE}/${key}.jpg`),
      universityPhotoSrcSet: () => `${STORAGE}/${FREE_PHOTO_KEY}-800.jpg 800w`,
    },
  });
  const html = renderToStaticMarkup(createElement(PhotoFigure, { content: { photoKey: FREE_PHOTO_KEY, name: "Sunway University" }, strings: universities }));
  const [photo, ...rest] = images(html);
  assert.equal(rest.length, 0);
  assert.match(photo, new RegExp(`src="${STORAGE}/${FREE_PHOTO_KEY}\\.jpg"`, "u"));
  assert.match(photo, new RegExp(`alt="${FREE_PHOTO.caption}"`, "u"));
  assertNoCredit(html, "university header", CREDIT_IN_DATA);
  assert.equal(renderToStaticMarkup(createElement(PhotoFigure, { content: { photoKey: null, name: "Без фото" }, strings: universities })), "");
});

test("the CSCA overview shows its two photos with alt text only, no credit or caption", () => {
  const { CscaOverview } = component("components/portal/csca/Overview.tsx", {
    "components/portal/csca/overview-photo-files": { cscaPhotoUrl: (path) => `/static/${path}` },
    "lib/portal/csca": cscaLib,
    "lib/portal/csca-overview": cscaOverviewLib,
    "lib/portal/i18n": portalI18n,
  });
  const html = renderToStaticMarkup(createElement(CscaOverview, {
    locale: "ru", sessionsShown: false, sessions: null, strings: portalI18n.PORTAL_DICTIONARIES.csca.ru,
  }));
  const photos = images(html);
  assert.equal(photos.length, 2, "hero and audience photos");
  for (const photo of photos) assert.match(photo, /alt="[^"]{10,}"/u, "a real description, not empty");
  const fromData = cscaOverviewLib.CSCA_OVERVIEW_PHOTOS.flatMap((entry) => [entry.author, entry.licence]);
  assert.ok(fromData.length >= 4 && fromData.every(Boolean), "the manifest still carries author and licence");
  assertNoCreditText(html, "CSCA overview", fromData);
  // Вопросы страницы раскрываются через <details>: панели проверяются только внутри рамок фото.
  const figures = [...html.matchAll(/<figure [^>]*>[\s\S]*?<\/figure>/gu)].map((match) => match[0]);
  assert.equal(figures.length, 2);
  for (const figure of figures) assertNoCreditPanel(figure, "CSCA photo frame");
});

test("the «Главная» path header keeps its capital photo and shows no credit, in both header layouts", () => {
  // Настоящие компоненты в отдельном процессе (как в portal-country-timeline-ui): шапка со страной и фото Пекина.
  const surfaces = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("./e2e/portal-static-render.cjs", import.meta.url))], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }));
  // home-*: шапка «Главной» на фото; admission-overview: обычная шапка пути на фото.
  for (const name of ["home-assisted", "home-path-finished", "admission-overview"]) {
    const html = surfaces.find((surface) => surface.name === name)?.html ?? "";
    assert.match(html, /<img src="\/geography\/cities\/cn-beijing-7288cd4b2583\.jpg"[^>]*class="pt-journey-photo-img"/u, `${name}: the capital photo`);
    assertNoCreditText(html, name);
    const start = html.indexOf('<header class="pt-journey-head"');
    assert.ok(start >= 0, `${name}: the path header`);
    assertNoCreditPanel(html.slice(start, html.indexOf("</header>", start)), `${name}: header`);
  }
});
