import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { staffCanAccessRoute } from "../src/lib/platform-access.ts";
import { buildV3Navigation } from "../src/lib/v3/navigation.ts";
import {
  GROUP_ICONS,
  LINK_ICONS,
  SHELL_TAB_SLOTS,
  shellTabLabel,
  shellTabs,
  toggleMenuGroup,
  trapFocusIndex,
  visibleNavigationLinks,
} from "../src/lib/v3/shell-tabs.ts";

/**
 * Э1.2 плана редизайна (25.09.2026): оболочка staff CRM — меню без верхней
 * панели, нижняя панель телефона и лист «Ещё» (AppShell.tsx); с Э1.5
 * (решение владельца 27.09) — единственная оболочка для всех. Живые снимки,
 * фокус листа, поле ответа над панелью и «Выйти» на 1280×800 меряет
 * tests/e2e/shell-static-render.cjs --screenshots; здесь — правила мест,
 * разметка оболочки и семантика листа.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Названия прав ролей (аудит доступа 26.09), без людей.
const SALES_KEYS = ["lead.read", "lead.sales.workflow.manage", "lead.sales.owner.assign", "sales.register.read", "sales.register.manage",
  "case.read.summary", "communication.read.full", "communication.manual.send", "staff.task.read", "staff.task.create", "task.create",
  "team.chat.general", "team.chat.sales", "reply.snippet.sales", "reply.snippet.all", "catalog.read", "knowledge.read.approved"];
const ADMISSIONS_KEYS = ["case.read.full", "case.read.summary", "case.route.manage", "case.update.append", "profile.read.full", "profile.manage",
  "document.read.full", "document.manage", "communication.read.full", "communication.manual.send", "lead.read", "task.create", "task.manage",
  "staff.task.read", "staff.task.create", "team.chat.admissions", "team.chat.general", "company.file.read", "reply.snippet.admissions", "catalog.read"];

const actor = (fields) => ({ systemRole: "staff", presentationRole: null, platformAccessVersion: 1, assignments: [], permissionKeys: [], ...fields });
const ACTORS = {
  admin: actor({ systemRole: "admin" }),
  "admin-preview-admissions": actor({ systemRole: "admin", presentationRole: "admissions" }),
  "admin-preview-sales": actor({ systemRole: "admin", presentationRole: "sales" }),
  "sales-staff": actor({ permissionKeys: SALES_KEYS }),
  "admissions-staff": actor({ permissionKeys: ADMISSIONS_KEYS }),
  "team-only": actor({ permissionKeys: ["staff.task.read", "staff.task.create", "team.chat.general"] }),
  "no-rights": actor({}),
};
const nav = (who, href = "/main") => {
  const url = new URL(href, "https://shell.test");
  return buildV3Navigation(ACTORS[who], url.pathname, url.searchParams);
};
const ids = (links) => links.map((link) => link.id);

test("tab slots per role follow the owner's order: admissions and Admin — Студенты · Задачи · Переписка, sales — Воронка · Задачи · Inbox", () => {
  // 27.09.2026 (owner decision): «Переписка» (its short name since 28.09.2026)
  // stands where «Переписки» of Э5 stood. «Заявки» are the admin's only since
  // 28.12.2026, so their sales slot goes to the next menu item, Inbox.
  const admissions = ["home", "admissions-worklist", "tasks", "messages"];
  const sales = ["home", "pipeline", "tasks", "inbox"];
  for (const [who, kind, expected] of [
    ["admin", "admissions", admissions],
    ["admin-preview-admissions", "admissions", admissions],
    ["admissions-staff", "admissions", admissions],
    ["admin-preview-sales", "sales", sales],
    ["sales-staff", "sales", sales],
  ]) {
    const tabs = shellTabs(nav(who));
    assert.equal(tabs.kind, kind, who);
    assert.deepEqual(ids(tabs.links), expected, who);
  }
  assert.deepEqual(shellTabs(nav("admin")).links.map((link) => link.label), ["Сегодня", "Студенты", "Задачи", "Переписка"]);
  assert.deepEqual(shellTabs(nav("sales-staff")).links.map((link) => link.label), ["Сегодня", "Воронка продаж", "Задачи", "Inbox"]);
  // WhatsApp does not make a sales role an admissions one. Sales have it as a
  // tab; the Admin's four slots are taken, so there it lives in «Ещё», which
  // lights up on its page.
  assert.equal(shellTabs(nav("sales-staff")).kind, "sales");
  for (const [who, inMore] of [["sales-staff", false], ["admin-preview-sales", false], ["admin", true]]) {
    assert.equal(nav(who, "/inbox").activeId, "inbox", who);
    assert.equal(shellTabs(nav(who, "/inbox")).currentInMore, inMore, who);
  }
  // The student chat highlights its own tab.
  assert.equal(shellTabs(nav("admissions-staff", "/messages?queue=all")).currentInMore, false);
});

test("tabs come only from the role's visible navigation: never an item it cannot open, never more than four plus «Ещё»", () => {
  for (const who of Object.keys(ACTORS)) {
    for (const href of ["/main", "/tasks", "/calendar", "/universities", "/pipeline"]) {
      const model = nav(who, href);
      const visible = visibleNavigationLinks(model);
      const tabs = shellTabs(model);
      assert.ok(tabs.links.length <= SHELL_TAB_SLOTS && SHELL_TAB_SLOTS + 1 === 5, `${who}: at most five slots with «Ещё»`);
      for (const link of tabs.links) {
        // Тот же объект навигации: адрес, подпись и маршрут не выдумываются.
        assert.ok(visible.includes(link), `${who} ${href}: ${link.id} is a visible menu item`);
        assert.ok(staffCanAccessRoute(ACTORS[who], link.route), `${who}: ${link.id} passes the route guard`);
        assert.notEqual(link.id, "settings", "«Настройки» stay in «Ещё»");
      }
      assert.equal(new Set(ids(tabs.links)).size, tabs.links.length, "no duplicate tab");
      assert.equal(tabs.currentInMore, model.activeId !== null && !ids(tabs.links).includes(model.activeId), `${who} ${href}`);
    }
  }
  // Роль без набора — первые видимые разделы по порядку меню.
  const team = shellTabs(nav("team-only", "/tasks"));
  assert.equal(team.kind, "other");
  assert.deepEqual(ids(team.links), ids(visibleNavigationLinks(nav("team-only", "/tasks"))).filter((id) => id !== "settings").slice(0, 4));
  assert.deepEqual(ids(shellTabs(nav("no-rights")).links), []);
  // Открытый раздел вне вкладок подсвечивает «Ещё».
  assert.equal(shellTabs(nav("admin", "/calendar")).currentInMore, true);
  assert.equal(shellTabs(nav("admin", "/tasks")).currentInMore, false);
});

test("every menu item has an icon from the existing set", () => {
  const icons = read("src/components/icons.tsx");
  for (const name of [...Object.values(LINK_ICONS), ...Object.values(GROUP_ICONS)]) {
    assert.match(icons, new RegExp(`\\| "${name}"`, "u"), name);
  }
  for (const who of Object.keys(ACTORS)) {
    for (const link of visibleNavigationLinks(nav(who))) assert.ok(LINK_ICONS[link.id], link.id);
    for (const group of nav(who).groups) assert.ok(GROUP_ICONS[group.id], group.id);
  }
  // «Сегодня» (Э3) — «солнце»; меню, вкладки и Ctrl+K берут знаки из одной таблицы.
  assert.equal(LINK_ICONS.home, "sun");
  assert.match(read("src/components/staff/AppShell.tsx"), /<Icon name=\{LINK_ICONS\[link\.id\]\} size=\{20\}/u);
  assert.match(read("src/components/staff/palette/CommandPalette.tsx"), /icon: LINK_ICONS\[destination\.id as V3NavigationLinkId\]/u);
});

test("icons tell the rail items apart: one glyph per meaning, three conversation items with three glyphs", () => {
  // Обе воронки — один смысл, один знак; всё остальное — свой знак у каждого пункта.
  const byIcon = new Map();
  for (const [id, icon] of Object.entries(LINK_ICONS)) byIcon.set(icon, [...(byIcon.get(icon) ?? []), id]);
  for (const [icon, ids] of byIcon) {
    if (icon === "funnel") assert.deepEqual(ids, ["pipeline", "admissions-pipeline"]);
    else assert.equal(ids.length, 1, `${icon} is shared by ${ids.join(", ")}`);
  }
  // 27.09.2026: «Переписка» поступления — квадратный пузырь, WhatsApp — круглый
  // (его собственная форма), «Командный чат» — два пузыря.
  assert.equal(LINK_ICONS.messages, "message-square");
  assert.equal(LINK_ICONS.inbox, "message-circle");
  assert.notEqual(LINK_ICONS.inbox, "phone", "conversations, not a call");
  assert.deepEqual(new Set([LINK_ICONS.messages, LINK_ICONS.inbox, LINK_ICONS["team-chat"]]).size, 3);
  // Групп и «Ещё» это тоже касается: их знаки не совпадают с пунктами.
  for (const icon of [...Object.values(GROUP_ICONS), "menu"]) assert.ok(!byIcon.has(icon), icon);
});

test("tab labels fit one line: short label only where the full one does not, and the visible label stays inside the accessible name", () => {
  const links = visibleNavigationLinks(nav("admin"));
  for (const link of links) {
    const label = shellTabLabel(link);
    if (label.name === undefined) {
      assert.equal(label.text, link.label, link.id);
    } else {
      assert.equal(label.name, link.label, link.id);
      assert.ok(label.name.toLowerCase().includes(label.text.toLowerCase()), `${link.id}: «${label.text}» is inside «${label.name}» (WCAG 2.5.3)`);
      assert.ok(label.text.length < label.name.length, link.id);
    }
  }
  assert.deepEqual(shellTabs(nav("sales-staff")).links.map((link) => shellTabLabel(link).text), ["Сегодня", "Воронка", "Задачи", "Inbox"]);
  assert.deepEqual(shellTabs(nav("admin")).links.map((link) => shellTabLabel(link).text), ["Сегодня", "Студенты", "Задачи", "Переписка"]);
  assert.equal(shellTabLabel({ id: "pipeline", label: "Воронка продаж" }).name, "Воронка продаж");
  // Owner decision 28.09.2026: the menu item itself is «Переписка» — the tab
  // needs no short label and no separate accessible name.
  assert.deepEqual(shellTabLabel({ id: "messages", label: "Переписка" }), { text: "Переписка", name: undefined });
  assert.deepEqual(shellTabLabel({ id: "inbox", label: "Inbox" }), { text: "Inbox", name: undefined });
});

test("menu groups open one at a time, except the group that holds the current page", () => {
  assert.deepEqual(toggleMenuGroup([], "sales", []), ["sales"]);
  assert.deepEqual(toggleMenuGroup(["sales"], "admissions", []), ["admissions"], "opening one closes the other");
  assert.deepEqual(toggleMenuGroup(["admissions"], "sales", ["admissions"]), ["admissions", "sales"], "the current page's group stays open");
  assert.deepEqual(toggleMenuGroup(["admissions", "sales"], "sales", ["admissions"]), ["admissions"], "a second press closes it");
  assert.deepEqual(toggleMenuGroup(["admissions"], "admissions", ["admissions"]), [], "the current group can be closed by hand");
  const shell = read("src/components/staff/AppShell.tsx");
  assert.match(shell, /useState<readonly V3NavigationGroup\["id"\]\[\]>\(activeGroups\)/u, "starts with the current page's group open");
  assert.match(shell, /onToggle=\{\(\) => setOpenGroups\(\(previous\) => toggleMenuGroup\(previous, group\.id, activeGroups\)\)\}/u);
});

test("Tab inside the «Ещё» sheet cycles and never leaves it", () => {
  assert.equal(trapFocusIndex(3, 0, false), 1);
  assert.equal(trapFocusIndex(3, 2, false), 0, "past the last item — back to the first");
  assert.equal(trapFocusIndex(3, 0, true), 2, "Shift+Tab on the first item — the last one");
  assert.equal(trapFocusIndex(3, 1, true), 0);
  assert.equal(trapFocusIndex(3, -1, false), 0, "focus outside the sheet comes back in");
  assert.equal(trapFocusIndex(3, -1, true), 2);
  assert.equal(trapFocusIndex(0, 0, false), -1);
});

// --- разметка оболочки (tests/e2e/shell-static-render.cjs --json) --------------
const surfaces = JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/shell-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
));
const surface = (name) => {
  const item = surfaces.find((entry) => entry.name === name);
  assert.ok(item, name);
  return item.html;
};
const count = (html, pattern) => [...html.matchAll(pattern)].length;
const EXPECTED_TABS = {
  admin: ["Сегодня", "Студенты", "Задачи", "Переписка"],
  admissions: ["Сегодня", "Студенты", "Задачи", "Переписка"],
  "admissions-staff": ["Сегодня", "Студенты", "Задачи", "Переписка"],
  sales: ["Сегодня", "Воронка", "Задачи", "Inbox"],
};
function tabbar(html) {
  const start = html.indexOf('<nav aria-label="Быстрые разделы"');
  assert.ok(start >= 0, "tab bar");
  return html.slice(start, html.indexOf("</nav>", start));
}

test("one shell: no top bar; menu holds create, bell, preview exit and account; phone tab bar per role with «Ещё»", () => {
  assert.equal(surfaces.length, 24, "пять страниц × четыре роли и свёрнутое меню у каждой роли");
  for (const { name, role, pathname, html } of surfaces) {
    assert.doesNotMatch(html, /data-shell-look|data-look/u, `${name}: no look switch`);
    assert.doesNotMatch(html, /md:min-h-16|Открыть навигацию/u, `${name}: no top bar, no old mobile toggle`);
    assert.equal(count(html, /data-testid="staff-logout"/gu), 1, `${name}: one account block`);
    assert.equal(count(html, /data-testid="active-role"/gu), 1, name);
    assert.match(html, /data-testid="v3-shell"/u);
    const bar = tabbar(html);
    const labels = [...bar.matchAll(/<a [^>]*data-shell-tab="[^"]+"[^>]*>.*?<span class="t-caption whitespace-nowrap">([^<]+)<\/span><\/a>/gu)].map((match) => match[1]);
    assert.deepEqual(labels, EXPECTED_TABS[role], `${name}: tab labels`);
    assert.equal(count(bar, /<li>/gu), labels.length + 1, `${name}: tabs plus «Ещё»`);
    assert.ok(labels.length + 1 <= 5);
    // Подпись в одну строку: колонка не уже своей подписи.
    assert.match(bar, new RegExp(`grid-template-columns:repeat\\(${labels.length + 1}, minmax\\(auto, 1fr\\)\\)`, "u"), `${name}: columns never narrower than their label`);
    if (role === "sales") assert.match(bar, /aria-label="Воронка продаж"[^>]*data-shell-tab="pipeline"/u, `${name}: the full name stays the accessible name`);
    else {
      // «Переписка» (28.09.2026): the label is the full name, so no aria-label.
      assert.match(bar, /<a [^>]*data-shell-tab="messages"[^>]*>(?:(?!<\/a>).)*<span class="t-caption whitespace-nowrap">Переписка<\/span><\/a>/u, `${name}: «Переписка» tab`);
      assert.doesNotMatch(bar, /<a (?=[^>]*data-shell-tab="messages")[^>]*aria-label=/u, `${name}: the visible label is the accessible name`);
    }
    assert.match(bar, /<button type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="([^"]+)"/u, `${name}: «Ещё» controls the sheet`);
    const sheetId = bar.match(/aria-controls="([^"]+)"/u)[1];
    // Закрытый лист — не диалог; открытый получает role="dialog" и aria-modal, свою
    // строку с логотипом и панель вкладок с «Закрыть» на месте «Ещё» (снимки).
    assert.match(html, new RegExp(`<div id="${sheetId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}" data-shell-menu="" class="[^"]*\\bhidden\\b`, "u"), `${name}: sheet closed by default`);
    assert.doesNotMatch(html, /Закрыть меню|v3-shell-sheet-tabbar/u, `${name}: the sheet's own bar renders only while open`);
    // Аккаунт: имя и роль в одну строку с подсказкой, «Выйти» — тихая кнопка без рамки и тени.
    assert.match(html, /<span class="t-meta mt-0\.5 block truncate text-fg-3" title="[^"]+" data-testid="active-role"/u, `${name}: role caption on one line`);
    assert.match(html, /<button type="submit" data-testid="staff-logout" class="inline-flex min-h-11 min-w-11 [^"]*"/u, `${name}: quiet sign-out`);
    assert.doesNotMatch(html, /<button type="submit" data-testid="staff-logout" class="[^"]*(v3-raised|border-control-edge)/u, `${name}: sign-out is not a raised button`);
    // Текущий раздел во вкладке — aria-current; иначе подсвечено «Ещё».
    const current = [...bar.matchAll(/<a [^>]*aria-current="page"[^>]*data-shell-tab="([^"]+)"/gu)].map((match) => match[1]);
    const inMore = /data-shell-tab="more" data-current-inside=""/u.test(bar);
    assert.ok(current.length + Number(inMore) <= 1, `${name}: one current place`);
    if (pathname === "/main") assert.deepEqual(current, ["home"], name);
    if (pathname === "/calendar" && role !== "sales") assert.ok(inMore, `${name}: «Календарь» lives in «Ещё»`);
    if (role === "admissions") {
      assert.match(html, /data-testid="preview-active"[\s\S]*Приёмная[\s\S]*data-testid="preview-role-admin"[\s\S]*Выйти из просмотра/u, `${name}: preview exit in the menu`);
      assert.match(html, /Просмотр: Приёмная/u, `${name}: phone top row names the previewed role`);
      assert.doesNotMatch(html, /Создать задачу|aria-label="Уведомления/u, `${name}: preview has no create or bell, as today`);
    } else {
      assert.doesNotMatch(html, /data-testid="preview-active"/u, name);
      assert.match(html, /aria-label="Уведомления: 3 непрочитанных"/u, `${name}: bell with count`);
      assert.match(html, /aria-label="Ещё: меню, непрочитанных уведомлений — 3"/u, `${name}: count reaches «Ещё»`);
      const [create = ""] = html.match(/<a [^>]*href="\/tasks\?create=staff"[^>]*>/u) ?? [];
      assert.match(create, /class="v3-raised [^"]*text-fg-2/u, `${name}: neutral «Создать задачу»`);
      assert.doesNotMatch(create, /bg-accent/u, `${name}: never red`);
    }
  }
  // Меню одно на всех страницах (решение владельца 06.11.2026): доски — те же 260 px с подписями, что и остальные
  // страницы; рейка 64 px — только когда сотрудник сам свернул меню (cookie, `menuCollapsed`).
  assert.match(surface("board-admin"), /data-shell-layout="board"/u);
  for (const name of ["board-admin", "admissions-board-admin", "home-admin", "students-admin", "calendar-admin"]) {
    assert.match(surface(name), /md:w-\[260px\]/u, `${name}: menu 260 px`);
    assert.doesNotMatch(surface(name), /md:w-16/u, `${name}: no automatic rail`);
    assert.doesNotMatch(surface(name), /<span class="min-w-0 md:sr-only">/u, `${name}: labels visible`);
    assert.match(surface(name), /data-testid="menu-collapse"[^>]*aria-expanded="true"[^>]*aria-label="Меню"/u, `${name}: collapse button`);
  }
  assert.match(surface("rail-admin"), /md:w-16/u);
  assert.doesNotMatch(surface("rail-admin"), /md:w-\[260px\]/u);
  assert.match(surface("rail-admin"), /data-testid="menu-collapse"[^>]*aria-expanded="false"[^>]*aria-label="Меню"/u);
});

// «Заявки» — первыми в «Продажах» (решение владельца 28.09.2026) и только у
// администратора (решение владельца 28.12.2026). Меню компьютера и лист «Ещё» —
// одна разметка (MenuLists), поэтому её проверка — проверка обоих.
const MENU_BY_ROLE = {
  // «ИИ-агент» (план ИИ-агента §12.2): после «Базы знаний» у всех, кому открыт маршрут (ai.agent.use).
  // «Маркетинг» и «Финансы» (решение владельца 26.10.2026) — разделы верхнего уровня после «Поступления», а не пункты «Общего».
  admin: { sales: ["/requests", "/pipeline", "/inbox", "/quick-replies"], sections: ["/marketing", "/partners", "/finance"], common: ["/tasks", "/team-chat", "/calendar", "/knowledge", "/ai-agents"] },
  // «Приёмная» (просмотр роли) и настоящий куратор с lead.read: «Продаж» в меню нет, Inbox с чатами своих студентов стоит в
  // «Поступлении» после «Переписки» (решение владельца 28.12.2026).
  admissions: { sales: null, sections: [], common: ["/tasks", "/team-chat", "/calendar", "/documents", "/ai-agents"] },
  "admissions-staff": { sales: null, sections: [], common: ["/tasks", "/team-chat", "/calendar", "/documents"] },
  sales: { sales: ["/pipeline", "/inbox", "/quick-replies"], sections: ["/finance"], common: ["/tasks", "/team-chat", "/calendar"] },
};
function menuOf(html) {
  const list = html.slice(html.indexOf('<ul aria-label="Навигация по разделам"'), html.indexOf('<section aria-label="Общее"'));
  const hrefs = (part) => [...part.matchAll(/href="(\/[^"]*)"/gu)].map((match) => match[1]);
  // Раскрывающийся список отдела; в рейке досок те же пункты ещё и в списке верхнего слоя.
  const group = (label) => {
    const start = list.indexOf(`<span class="min-w-0 flex-1">${label}</span>`);
    if (start < 0) return null;
    const items = list.slice(start).match(/<ul id="[^"]+"[^>]*class="ms-3[^"]*">([\s\S]*?)<\/ul>/u)?.[1] ?? assert.fail(label);
    const rail = list.slice(start).match(new RegExp(`^[\\s\\S]*?</button>(?:<button [^>]*>[\\s\\S]*?</button><div [^>]*role="group" aria-label="${label}"[^>]*>[\\s\\S]*?<ul [^>]*>([\\s\\S]*?)</ul>)?`, "u"))?.[1];
    if (rail !== undefined) assert.deepEqual(hrefs(rail), hrefs(items), `${label}: rail list`);
    return hrefs(items);
  };
  // Разделы верхнего уровня — ссылки с подписью заголовка отдела (`t-label`), не раскрытия.
  const sections = [...list.matchAll(/<a class="v3-choice[^"]*\bt-label\b[^"]*" href="(\/[^"]*)"/gu)].map((match) => match[1]);
  const common = html.match(/<section aria-label="Общее"[\s\S]*?<\/section>/u)?.[0] ?? "";
  return { sales: group("Продажи"), sections, common: hrefs(common), rail: /role="group" aria-label="(?:Продажи|Поступление)"/u.test(list) };
}

test("menu per role: «Заявки» lead «Продажи» of the admin and stand nowhere else, «Общее» starts with «Задачи», «Маркетинг» and «Финансы» stand between", () => {
  for (const { name, role, html } of surfaces) {
    const { rail, ...menu } = menuOf(html);
    assert.equal(rail, name.startsWith("rail-"), `${name}: rail list only when collapsed`);
    assert.deepEqual(menu, MENU_BY_ROLE[role], name);
    const everyMenuLink = html.slice(html.indexOf('<ul aria-label="Навигация по разделам"'), html.indexOf("</section>", html.indexOf('<section aria-label="Общее"')));
    const lists = rail ? 2 : 1;
    assert.equal(count(everyMenuLink, /href="\/requests"/gu), menu.sales?.includes("/requests") ? lists : 0, `${name}: «Заявки» stand once in the menu`);
    if (menu.sales === null) assert.match(everyMenuLink, /href="\/messages"[\s\S]*?href="\/inbox"[\s\S]*?href="\/profile"/u, `${name}: Inbox stands in «Поступление» after «Переписка»`);
  }
  // Свёрнутое меню показывает те же пункты отдела в верхнем слое.
  assert.ok(menuOf(surface("rail-admin")).rail, "the collapsed menu renders the rail list");
});

// Решение владельца 26.10.2026: «Маркетинг» и «Финансы» — разделы верхнего уровня на уровне заголовков
// «Продажи»/«Поступление», но одно место назначения каждый: ссылка той же строки, без раскрытия и без стрелки.
test("«Маркетинг» and «Финансы» are one-link sections at the level of the department headings, with no disclosure", () => {
  const html = surface("home-admin");
  const list = html.slice(html.indexOf('<ul aria-label="Навигация по разделам"'), html.indexOf('<section aria-label="Общее"'));
  const headings = [...list.matchAll(/<button type="button" aria-expanded="[^"]+" aria-controls="[^"]+" class="flex min-h-11 w-full items-center gap-3 rounded-nav px-3 py-2 [^"]*"><svg[\s\S]*?<span class="min-w-0 flex-1">([^<]+)<\/span>/gu)].map((match) => match[1]);
  assert.deepEqual(headings, ["Продажи", "Поступление"], "only the two departments are disclosures");
  const anchors = [...list.matchAll(/<a class="(v3-choice[^"]*\bt-label\b[^"]*)" href="(\/[^"]*)">([\s\S]*?)<\/a>/gu)];
  assert.deepEqual(anchors.map((match) => match[2]), ["/marketing", "/partners", "/finance"]);
  const lastDepartment = list.lastIndexOf("Университеты");
  for (const [, classes, , body] of anchors) {
    // Строка как у заголовка отдела: тот же отступ и 44 px, подпись `t-label`; значок один, стрелки нет.
    assert.match(classes, /\bmin-h-11\b[^"]*\bgap-3\b[^"]*\brounded-nav\b[^"]*\bpx-3\b[^"]*\bt-label\b/u);
    assert.equal(count(body, /<svg\b/gu), 1, "one glyph, no chevron");
    assert.ok(list.indexOf(body) > lastDepartment, "after the last department item");
  }
  assert.doesNotMatch(anchors.map((match) => match[0]).join(""), /aria-expanded|aria-controls|<ul\b|\shidden[=>]/u, "no disclosure, no sub-list");
  // Лист «Ещё» (`flat`): подписей отделов над строками раздела нет, поэтому первая строка раздела отделена
  // той же волосяной линией, что «Общее», — иначе «Маркетинг» читался бы продолжением «Поступления».
  assert.match(read("src/components/staff/AppShell.tsx"), /navigation\.sections\.map\(\(link, index\) => \(\s*<li key=\{link\.id\} className=\{cn\(flat && index === 0 && "mt-2 border-t border-border pt-2"\)\}>\s*<MenuLink link=\{link\} activeId=\{navigation\.activeId\} section rail=\{rail\}/u);
  // Тот же пункт — и в рейке досок: значок с подписью-подсказкой, как «Сегодня».
  const rail = surface("rail-admin");
  assert.match(rail, /href="\/marketing"[^>]*>(?:(?!<\/a>).)*<span class="min-w-0 md:sr-only">Маркетинг<\/span>/u);
  assert.match(rail, /href="\/finance"[^>]*>(?:(?!<\/a>).)*<span class="min-w-0 md:sr-only">Отчёты<\/span>/u);
  // Роли без прав их не получают, а «Общее» не теряет и не приобретает пункты.
  // С 06.11.2026 «Финансы» открыты и тем, кто читает «Отчёт продаж» (его вкладка), но «Маркетинг» — только Admin; просмотр роли «Приёмная» ничего из этого не видит.
  assert.doesNotMatch(surface("home-admissions"), /href="\/(?:marketing|partners|finance)"/u, "home-admissions");
  assert.doesNotMatch(surface("home-sales"), /href="\/(?:marketing|partners)"/u, "home-sales");
  assert.match(surface("home-sales"), /href="\/finance"/u, "home-sales: «Финансы» for sales report readers");
  // A lead reader without report records (admissions staff) gets NO «Финансы» (owner, 06.11.2026): her «Динамика продаж» stays under «Сегодня».
  assert.doesNotMatch(surface("home-admissions-staff"), /href="\/(?:marketing|finance)"/u, "home-admissions-staff");
});

test("the sheet is a modal dialog while open: inert page, Escape and «Закрыть» return focus to «Ещё», focus trapped", () => {
  const shell = read("src/components/staff/AppShell.tsx");
  assert.match(shell, /role=\{sheetOpen \? "dialog" : undefined\}\s*aria-modal=\{sheetOpen \? true : undefined\}\s*aria-labelledby=\{sheetOpen \? headingId : undefined\}/u);
  assert.equal(count(shell, /inert=\{sheetOpen\}/gu), 4, "skip link, phone top row, content and tab bar are inert under the sheet");
  assert.match(shell, /if \(event\.key === "Escape"\) \{\s*event\.preventDefault\(\);\s*closeSheet\(true\);/u);
  assert.match(shell, /trapFocusIndex\(focusables\.length, focusables\.indexOf\(document\.activeElement as HTMLElement\), event\.shiftKey\)/u);
  assert.match(shell, /closeRef\.current\?\.focus\(\);/u, "focus moves into the sheet");
  assert.match(shell, /returnFocus\.current = false;\s*moreRef\.current\?\.focus\(\);/u, "focus returns to «Ещё»");
  assert.match(shell, /onClick=\{\(\) => closeSheet\(true\)\}/u, "«Закрыть» returns focus too");
  // Любой переход закрывает лист; «Назад» на тот же адрес его не открывает.
  assert.match(shell, /if \(sheetAt !== null && sheetAt !== address\) setSheetAt\(null\);/u);
  // Лист и меню — одна разметка: уведомления опрашиваются один раз.
  assert.equal(count(shell, /<StaffNotifications /gu), 1);
});

test("phone chrome and window-height pages share rem units, so the composer stays above the tab bar", () => {
  const css = read("src/app/(staff)/staff.css");
  assert.match(css, /@media \(width < 48rem\) \{\s*\.v3-world\[data-surface="staff"\] \{\s*--shell-top: 3\.5rem;\s*--shell-tabbar: 3\.5rem;\s*--shell-safe-bottom: env\(safe-area-inset-bottom, 0px\);/u);
  assert.match(css, /\.v3-world\[data-surface="staff"\] \[data-shell-content\] main:is\(\.h-dvh, \[class\*="100dvh"\]\) \{\s*height: calc\(100dvh - var\(--shell-top\) - var\(--shell-tabbar\) - var\(--shell-safe-bottom\)\);/u);
  const shell = read("src/components/staff/AppShell.tsx");
  assert.match(shell, /flex h-\[var\(--shell-top\)\] shrink-0/u, "top row height is the variable");
  assert.match(shell, /grid h-\[var\(--shell-tabbar\)\]/u, "tab bar height is the variable");
  assert.match(shell, /max-md:pb-\[calc\(var\(--shell-tabbar\)\+var\(--shell-safe-bottom\)\)\]/u, "content clears the tab bar");
  // «Переписка» и «Командный чат» — страницы «на окно» под правилом.
  // С #1327 обе страницы рисуют «Новый вид» (его рамки сами держат высоту окна под `isFillRoute`), прежних рамок в страницах нет.
  assert.match(read("src/app/(staff)/messages/page.tsx"), /<CaseChatNextLazy/u);
  assert.match(read("src/app/(staff)/team-chat/page.tsx"), /<TeamChatNextLazy/u);
  // WhatsApp (PartShell `fill`, отдельная страница «Продаж») своей высоты не
  // задаёт: от 768 px её даёт колонка оболочки по `isFillRoute`.
  assert.match(read("src/components/staff/PartShell.tsx"), /fill \? "flex flex-col py-6 md:min-h-0 md:flex-1"/u);
  assert.match(read("src/app/(staff)/inbox/page.tsx"), /<InboxNextLazy/u);
  assert.match(shell, /const fill = isFillRoute\(pathname, query\.get\("tab"\)\);/u);
  assert.match(shell, /fill && "md:flex md:h-dvh md:flex-col"/u, "the content column is window-high on fill routes");
  assert.match(shell, /fill && "md:flex md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto"/u);
  assert.doesNotMatch(shell, /board && "md:flex md:h-dvh/u, "not only boards");
  // Движение листа выключает prefers-reduced-motion; строка и панель вкладок листа стоят на месте.
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.v3-world\[data-surface="staff"\] \[data-shell-menu\]\[data-sheet-open\] > \[data-shell-menu-body\] \{\s*animation: v3-shell-sheet-in 180ms/u);
});

test("without a top bar every page title starts at one height, level with the logo row", () => {
  const css = read("src/app/(staff)/staff.css");
  assert.match(css, /\.v3-world\[data-surface="staff"\] \{[^}]*--shell-page-top: 1\.5rem;/u);
  assert.match(css, /@media \(width < 48rem\) \{\s*\.v3-world\[data-surface="staff"\] \{[^}]*--shell-page-top: 1\.25rem;/u);
  // PageHeader страниц (PartShell, доски, «Переписка»): Э5 вынес
  // заголовок переписки по делу из шапки списка в PageHeader страницы, и
  // отдельный сдвиг заголовка «Сообщений» не нужен.
  assert.match(css, /\[data-shell-content\] main:has\(> div:first-child > div:first-child > h1\.t-page-title\) \{\s*padding-top: var\(--shell-page-top\);/u);
  assert.doesNotMatch(css, /main\[aria-label="Сообщения"\]/u);
  assert.match(read("src/components/ui.tsx"), /<div className=\{cn\("flex flex-wrap items-start justify-between gap-4", className\)\}>\s*<div className="min-w-0">\s*<h1 className="t-page-title/u, "PageHeader keeps the structure the rule reads");
  assert.doesNotMatch(read("src/components/staff/case-chat/CaseChatThread.tsx"), /<h1\b/u);
  // Логотип: `pt-3.5` + 51 px высоты — центр на 40 px, как у заголовка 24 + 32/2.
  assert.match(read("src/components/staff/AppShell.tsx"), /"hidden shrink-0 items-center justify-between gap-2 pb-4 pe-3 ps-5 pt-3\.5 md:flex"/u);
});

test("a menu list longer than the window shows a cue at the clipped edge", () => {
  const css = read("src/app/(staff)/staff.css");
  // Э6 (27.09.2026): below — the last visible items fade into the menu and the
  // account row carries a shadow; above — the inset shadow as before.
  assert.match(css, /\.v3-world \[data-shell-scroll\]\[data-more-below\]::after \{[^}]*position: sticky;[^}]*bottom: 0;[^}]*background: linear-gradient\(to bottom, transparent, color-mix\(in srgb, var\(--surface\) 75%, transparent\)\);[^}]*pointer-events: none;/u);
  assert.match(css, /\[data-shell-scroll\]\[data-more-below\] \+ \[data-shell-account\] \{[^}]*box-shadow: 0 -6px 10px -6px/u);
  assert.match(css, /\[data-shell-scroll\]\[data-more-above\] \{\s*box-shadow: inset 0 8px 8px -6px/u);
  const shell = read("src/components/staff/AppShell.tsx");
  assert.match(shell, /data-more-above=\{edges\.above \? "" : undefined\}\s*data-more-below=\{edges\.below \? "" : undefined\}/u);
  assert.match(shell, /const below = scroller\.scrollTop \+ scroller\.clientHeight < scroller\.scrollHeight - 1;/u);
  assert.match(shell, /observer\.observe\(scroller\);\s*observer\.observe\(content\);/u, "recomputed when a group opens or the window changes");
  assert.match(shell, /const edges = useScrollEdges\(scrollRef, listRef\);/u);
});

test("one shell for every staff member: the layout has no look switch, the old shell and the bar bell are gone", () => {
  const layout = read("src/app/(staff)/layout.tsx");
  // Счётчик запросов на удаление аккаунта (миграция 315, UI-F6) приходит от сервера вместе с уведомлениями; пункт «Финансы»
  // (миграция 323) — точная проверка права на всю организацию, её тоже считает layout.
  // «Новый вид» (#1327): `data-ui="next"` у всех, переключателя нет (tests/ui-next-foundation.test.mjs).
  assert.match(layout, /<div className="v3-world" data-surface="staff" data-ui="next">\s*<AppShell actor=\{actor\}/u);
  assert.doesNotMatch(layout, /look/iu, "no look is read or passed");
  assert.equal(existsSync(new URL("../src/components/staff/AppShellNext.tsx", import.meta.url)), false, "one shell file");
  const appShell = read("src/components/staff/AppShell.tsx");
  assert.doesNotMatch(appShell, /CurrentAppShell|AppShellNext|look|md:min-h-16|Открыть навигацию/u, "no second shell and no top bar");
  // Колокольчик — один вид: кнопка меню с панелью в верхнем слое.
  const notifications = read("src/components/staff/StaffNotifications.tsx");
  assert.doesNotMatch(notifications, /variant|"bar"/u);
  assert.match(notifications, /ref=\{panelRef\} popover="manual"/u);
});

// Решение владельца 06.11.2026: меню одно на всех страницах; рейка — только выбор сотрудника, он хранится в cookie.
test("collapse is the employee's choice and survives reloads: one cookie name, written by the button, read by the layout; links show a pending mark", () => {
  const tabs = read("src/lib/v3/shell-tabs.ts");
  assert.match(tabs, /export const MENU_COLLAPSED_COOKIE = "evo-menu";/u);
  const shell = read("src/components/staff/AppShell.tsx");
  assert.match(tabs, /document\.cookie = `\$\{MENU_COLLAPSED_COOKIE\}=\$\{collapsed \? "rail" : "full"\}; path=\/; max-age=31536000; samesite=lax\$\{location\.protocol === "https:" \? "; secure" : ""\}`/u);
  assert.match(shell, /rememberMenuCollapsed\(next\)/u);
  assert.match(read("src/app/(staff)/layout.tsx"), /\(await cookies\(\)\)\.get\(MENU_COLLAPSED_COOKIE\)\?\.value === "rail"/u);
  // Клик по пункту отвечает сразу: пока страница читается на сервере, пункт пульсирует (без движения при reduced-motion).
  assert.match(shell, /pending && "animate-pulse motion-reduce:animate-none"/u);
});

// Ревью #1378: `loading.tsx` — граница Suspense маршрута, и ответ 307/404 страницы становится 200.
test("routes that redirect or answer 404 from the page have no route-level loading boundary", () => {
  for (const route of ["documents", "messages"]) {
    assert.equal(existsSync(new URL(`../src/app/(staff)/${route}/loading.tsx`, import.meta.url)), false, `${route}: loading.tsx нет: страница отвечает редиректом или notFound()`);
    assert.match(read(`src/app/(staff)/${route}/page.tsx`), /redirect\(|notFound\(/u, `${route}: страница сама решает статус`);
  }
  assert.equal(existsSync(new URL("../src/app/(staff)/loading.tsx", import.meta.url)), false, "общего loading.tsx у группы нет");
});

test("boards stay side by side from a 700 px container on every laptop width with the 260 px menu; they scroll sideways instead of stacking", () => {
  for (const file of [
    "src/components/staff/admissions-pipeline-next/AdmissionsBoardNext.tsx",
    "src/components/staff/admissions-pipeline-next/AdmissionsColumnNext.tsx",
    "src/components/staff/pipeline-next/PipelineBoardGrid.tsx",
    "src/components/staff/pipeline-next/PipelineColumn.tsx",
    "src/app/(staff)/admissions-pipeline/loading.tsx",
    "src/app/(staff)/pipeline/loading.tsx",
  ]) assert.doesNotMatch(read(file), /@(?:max-)?[56]xl/u, `${file}: порог доски не @5xl/@6xl (контейнер 1020 px при окне 1280)`);
  assert.match(read("src/components/staff/admissions-pipeline-next/AdmissionsBoardNext.tsx"), /@\[43\.75rem\]:overflow-x-auto @\[43\.75rem\]:\[grid-template-columns:repeat\(var\(--board-cols\),minmax\(208px,1fr\)\)\]/u);
  assert.match(read("src/components/staff/pipeline-next/PipelineBoardGrid.tsx"), /@\[43\.75rem\]:overflow-auto @\[43\.75rem\]:\[grid-template-columns:repeat\(var\(--board-cols\),minmax\(15rem,1fr\)\)\]/u);
  assert.match(read("src/components/kit/DataTableParts.tsx"), /hidden @\[60rem\]:table-cell/u);
});

test("верхняя строка телефона — область header (banner): читалка находит логотип среди областей", () => {
  const shell = readFileSync(new URL("../src/components/staff/AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /<header\n\s+inert=\{sheetOpen\}\n\s+data-testid="v3-shell-topbar"/u);
  assert.doesNotMatch(shell, /<div\n\s+inert=\{sheetOpen\}\n\s+data-testid="v3-shell-topbar"/u);
});

// «Отчёты» и «Партнёры» решает база: оболочка передаёт её ответ в меню. С 01.01.2027 «Партнёры» есть и у руководителя продаж.
test("the menu follows the database answers for «Отчёты» and «Партнёры»; a role preview never gets «Партнёры»", () => {
  const sections = (answers) => {
    const rendered = JSON.parse(execFileSync(
      process.execPath,
      [fileURLToPath(new URL("./e2e/shell-static-render.cjs", import.meta.url)), "--json"],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SHELL_SECTIONS: JSON.stringify(answers) } },
    ));
    return (name) => menuOf(rendered.find((entry) => entry.name === name).html).sections;
  };
  const yes = sections({ partnersSection: true, financeSection: true });
  assert.deepEqual(yes("home-sales"), ["/partners", "/finance"], "the head of sales");
  assert.deepEqual(yes("home-accountant"), ["/partners", "/finance"]);
  assert.deepEqual(yes("home-admissions"), [], "a role preview");
  const no = sections({ partnersSection: false, financeSection: false });
  assert.deepEqual(no("home-admin"), ["/marketing", "/finance"]);
  assert.deepEqual(no("home-sales"), ["/finance"]);
  assert.deepEqual(no("home-accountant"), []);
});

// Решение владельца 26.12.2026: число пришедших сообщений студентов — у значка переписки.
test("unread student messages show on «Переписка»: phone tab, its menu link and the closed department or rail icon", () => {
  const render = (unread) => JSON.parse(execFileSync(
    process.execPath,
    [fileURLToPath(new URL("./e2e/shell-static-render.cjs", import.meta.url)), "--json"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SHELL_CHAT_UNREAD: String(unread) } },
  ));
  const chat = render(4);
  for (const name of ["home-admin", "home-admissions", "home-admissions-staff"]) {
    const html = chat.find((entry) => entry.name === name).html;
    const bar = tabbar(html);
    assert.match(bar, /<a [^>]*aria-label="Переписка: непрочитанных сообщений: 4"[^>]*data-shell-tab="messages"[^>]*>(?:(?!<\/a>).)*data-testid="v3-shell-badge"[^>]*>4<\/span>/u, `${name}: phone tab`);
    // Ссылка «Переписка» в меню и закрытый отдел «Поступление» на главной (отдел не открыт).
    assert.match(html, /<a [^>]*aria-label="Переписка: непрочитанных сообщений: 4"[^>]*href="\/messages"/u, `${name}: menu link`);
    assert.match(html, /<button type="button" aria-expanded="false" aria-controls="[^"]+" aria-label="Поступление: непрочитанных сообщений: 4"/u, `${name}: closed department`);
  }
  const rail = chat.find((entry) => entry.name === "rail-admin").html;
  assert.match(rail, /aria-label="Поступление: непрочитанных сообщений: 4"/u, "rail department icon");
  // Без сообщений число нигде не появляется.
  for (const { name, html } of render(0)) assert.doesNotMatch(html, /непрочитанных сообщений/u, name);
  assert.match(render(120).find((entry) => entry.name === "home-admin").html, />99\+<\/span>/u);
});
