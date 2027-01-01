"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Снимки и проверки «пакет фото в чате» в Chromium для tests/e2e/chats-next-static-render.cjs --screenshots: сетка,
 * окно просмотра, клавиатура, неушедшие файлы и настоящий путь отправки из поля ответа (серверные действия — синтетика
 * стенда, ничего не отправляется).
 */
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { PACK, DESCRIPTION } = require("./chats-next-album-fixtures.cjs");

const DESKTOP = { d1440: { width: 1440, height: 900 }, d1024: { width: 1024, height: 800 } };

module.exports = async function albumChecks({ browser, pages, fixtures, outDir, report, fx, AxeBuilder }) {
  async function open(name, viewport, before) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    if (before) await context.addInitScript(before.script, before.argument);
    const page = await context.newPage();
    await page.clock.install({ time: Date.parse(fixtures[name].props.view.selected.chat.readAt) });
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    await page.goto(pathToFileURL(pages[name]).href, { waitUntil: "load" });
    await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 15_000 });
    await page.waitForSelector("[data-testid=v3-inbox-chat]");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);
    return { context, page, errors };
  }
  const shot = (page, name) => page.screenshot({ path: join(outDir, `${name}.png`) });
  const feedText = (page) => page.locator("[data-testid=v3-inbox-messages]").innerText();
  const album = (page) => page.locator("[data-testid=v3-inbox-album]");
  const axe = async (page, selector) => (await new AxeBuilder({ page }).include(selector).analyze()).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);

  for (const [key, viewport] of Object.entries(DESKTOP)) {
    const { context, page, errors } = await open("inbox-chat-album", viewport);
    await shot(page, `inbox-album-${key}`);
    const text = await feedText(page);
    report(`album ${key}: one bubble, ten thumbnails, no file captions`, await album(page).count() === 1
      && await album(page).locator("ul[aria-label='Фото и видео'] img").count() === 10 && !/photo_|📎/u.test(text), text.slice(0, 200));
    report(`album ${key}: the PDF is a card with its name`, await page.getByRole("button", { name: "Открыть вложение Цены.pdf" }).count() === 1, null);
    const size = await page.evaluate(() => { const node = document.querySelector(".v3-inbox-feed"); return { sideways: node.scrollWidth - node.clientWidth, tiles: [...node.querySelectorAll("ul[aria-label='Фото и видео'] button")].map((tile) => `${tile.offsetWidth}x${tile.offsetHeight}`) }; });
    report(`album ${key}: tiles keep one reserved size, no sideways scroll`, size.sideways === 0 && new Set(size.tiles).size === 1 && size.tiles[0] === "120x120", size);
    report(`album ${key}: axe`, (await axe(page, "[data-testid=v3-inbox-chat]")).length === 0, await axe(page, "[data-testid=v3-inbox-chat]"));

    const third = page.getByRole("button", { name: "Открыть: Фото 3 из 10" });
    await third.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    const title = () => dialog.getByRole("heading").innerText();
    report(`album ${key}: Enter opens the viewer on the chosen photo with «Скачать»`, await title() === "Фото 3 из 10" && await dialog.getByRole("link", { name: "Скачать" }).count() === 1, await title());
    await page.keyboard.press("ArrowRight");
    const after = await title();
    await dialog.getByRole("button", { name: "Предыдущий файл" }).click();
    await page.keyboard.press("ArrowLeft");
    report(`album ${key}: arrows and buttons step through the files`, after === "Фото 4 из 10" && await title() === "Фото 2 из 10", [after, await title()]);
    await shot(page, `inbox-album-viewer-${key}`);
    report(`album ${key}: axe in the viewer`, (await axe(page, "[role=dialog]")).length === 0, await axe(page, "[role=dialog]"));
    for (let step = 0; step < 12; step += 1) await page.keyboard.press("ArrowRight");
    report(`album ${key}: the last file is the PDF, «Следующий» stops there`, await title() === "Цены.pdf" && await dialog.locator("iframe").count() === 1
      && await dialog.getByRole("button", { name: "Следующий файл" }).getAttribute("aria-disabled") === "true", await title());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    report(`album ${key}: Esc closes and focus returns to the opening tile`, await page.getByRole("dialog").count() === 0 && await third.evaluate((node) => node === document.activeElement), null);
    report(`album ${key}: no page errors`, errors.length === 0, errors);
    await context.close();
  }

  // Эхо ещё не пришло: место занято, одна строка с названием пакета, через 15 с чат перечитывается; через 10 минут — правда.
  {
    const { context, page, errors } = await open("inbox-chat-album-sending", DESKTOP.d1440);
    await shot(page, "inbox-album-sending-d1440");
    const height = () => album(page).evaluate((node) => node.offsetHeight);
    const before = await height();
    report("album sending: placeholder names the pack, not the file", (await feedText(page)).includes(`Фото отправляется… · ${PACK}`) && !(await feedText(page)).includes("photo_"), await feedText(page));
    await page.clock.runFor(21_000);
    report("album sending: the chat rereads while it waits for the files", await page.evaluate(() => window.__harness.refreshes) >= 1, await page.evaluate(() => window.__harness.refreshes));
    report("album sending: the bubble keeps its height", await height() === before, [before, await height()]);
    await page.clock.fastForward(11 * 60_000);
    await page.waitForTimeout(100);
    report("album sending: no endless «отправляется»", !/Фото отправляется/u.test(await feedText(page)), await feedText(page));
    report("album sending: no page errors", errors.length === 0, errors);
    await context.close();
  }
  // Браузер, из которого отправляли, помнит, что эти отправки — файлы (без этого они остались бы обычным текстом).
  const storeKey = `evo-whatsapp-chat-v1:${fx.ORG}:${fx.ME}:${fx.WA_CONVERSATION}`;
  const seed = (value) => ({
    script: ({ key, stored }) => { if (!window.sessionStorage.getItem("seeded")) { window.localStorage.setItem(key, stored); window.sessionStorage.setItem("seeded", "1"); } },
    argument: { key: storeKey, stored: JSON.stringify(value) },
  });
  const own = seed({ draft: "", local: [], files: fixtures["inbox-chat-album-failed"].props.view.selected.chat.attempts.map((attempt) => attempt.requestId) });
  for (const [name, key] of [["no-echo", "d1440"], ["failed", "d1440"], ["failed", "d1024"], ["one", "d1024"]]) {
    const { context, page, errors } = await open(`inbox-chat-album-${name}`, DESKTOP[key], name === "failed" ? own : undefined);
    await shot(page, `inbox-album-${name}-${key}`);
    report(`album ${name} ${key}: no file captions`, !/photo_|📎/u.test(await feedText(page)), await feedText(page));
    if (name === "failed") {
      report(`album failed ${key}: each unsent photo keeps its state and action beside the grid`,
        await page.getByRole("group", { name: "Фото 5 из 6" }).getByRole("button", { name: /Вернуть|Убрать/u }).count() === 0
        && await page.getByRole("group", { name: "Фото 6 из 6" }).getByRole("button", { name: /Проверить результат/u }).count() === 1
        && (await feedText(page)).includes("Не доставлено: фото 2"), await feedText(page));
    }
    report(`album ${name} ${key}: axe`, (await axe(page, "[data-testid=v3-inbox-chat]")).length === 0, await axe(page, "[data-testid=v3-inbox-chat]"));
    report(`album ${name} ${key}: no page errors`, errors.length === 0, errors);
    await context.close();
  }

  // Настоящий путь отправки: текст и десять файлов под полем → «Отправить». Сервер стенда не отвечает (`hold`) или отвечает отказом.
  const attachments = Array.from({ length: 10 }, (_, index) => ({ nodeId: `synthetic-${index}`, title: `photo_${String(index + 1).padStart(2, "0")}.jpeg`, pack: PACK }));
  {
    const { context, page } = await open("inbox-chat", DESKTOP.d1440, seed({ draft: DESCRIPTION, attachments, local: [] }));
    await page.evaluate(() => { window.__harness.hold = true; });
    await page.getByRole("button", { name: "Отправить" }).click();
    await page.waitForTimeout(200);
    await shot(page, "inbox-album-send-click-d1440");
    const order = await page.evaluate(() => [...document.querySelectorAll("[data-testid=v3-inbox-outgoing], [data-testid=v3-inbox-album]")].map((node) => node.dataset.testid));
    report("send: the text bubble, then one album of ten placeholders", order.join() === "v3-inbox-outgoing,v3-inbox-album"
      && await album(page).getByRole("img").count() === 10 && (await feedText(page)).includes(`Фото отправляется… · ${PACK}`), order);
    await context.close();
  }
  {
    const { context, page } = await open("inbox-chat", DESKTOP.d1440, seed({ draft: "", attachments, local: [] }));
    await page.getByRole("button", { name: "Отправить" }).click();
    await page.getByRole("group", { name: "Фото 1 из 1" }).waitFor();
    await shot(page, "inbox-album-send-lost-d1440");
    report("send: a file that did not go stays with «Повторить», the rest return under the field",
      await page.getByRole("group", { name: "Фото 1 из 1" }).getByRole("button", { name: "Повторить" }).count() === 1
      && await page.locator("[data-testid=v3-inbox-chat] form, [data-testid=v3-inbox-chat]").getByText("photo_10.jpeg").count() >= 1, await feedText(page));
    await context.close();
  }
};
