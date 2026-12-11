import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("src/app/(staff)/staff.css");
// Базовые значения — первый блок `.v3-world { … }` (их делит кабинет студента);
// облик staff CRM (`[data-surface="staff"]`, Э1.5) проверяет tests/v3-staff-look.test.mjs.
const baseBlock = css.slice(css.indexOf(".v3-world {"), css.indexOf("}", css.indexOf(".v3-world {")));
const tokens = Object.fromEntries([...baseBlock.matchAll(/--([a-z0-9-]+):\s*(#[a-f0-9]{6});/gu)]
  .map((match) => [match[1], match[2]]));

function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../gu).map((part) => {
    const value = parseInt(part, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

function contrast(fg, bg) {
  const values = [luminance(tokens[fg]), luminance(tokens[bg])].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("actual workbench text and control boundaries meet contrast thresholds", () => {
  for (const surface of ["surface", "bg", "surface-2", "surface-3"]) {
    for (const text of ["text", "text-2", "text-3", "accent-text"]) {
      assert.ok(contrast(text, surface) >= 4.5, `${text} on ${surface}`);
    }
    assert.ok(contrast("control-edge", surface) >= 3, `control edge on ${surface}`);
    assert.ok(contrast("focus-ring", surface) >= 3, `focus ring on ${surface}`);
  }
  for (const status of ["ok", "warn", "danger", "info"]) {
    assert.ok(contrast(status, `${status}-weak`) >= 4.5, `${status} label`);
  }
  assert.ok(contrast("on-accent", "accent") >= 4.5);
  assert.ok(contrast("on-accent", "accent-2") >= 4.5);
  assert.ok(contrast("accent-text", "accent-weak") >= 4.5);
  assert.equal(tokens.accent, "#d70217");
});

test("original logo bytes are preserved and statically imported outside auth routes", () => {
  const logo = readFileSync(new URL("../public/brand/evo-logo.png", import.meta.url));
  assert.equal(createHash("sha256").update(logo).digest("hex"),
    "a0cab0e419cefc7df84cfdb1ebee5b554f0794fab579fd098247968af3a8c094");
  assert.equal(logo.readUInt32BE(16), 1843);
  assert.equal(logo.readUInt32BE(20), 842);
  const component = read("src/components/platform/brand/EvoLogo.tsx");
  assert.match(component, /import evoLogo from "\.\.\/\.\.\/\.\.\/\.\.\/public\/brand\/evo-logo\.png"/u);
  // 08.11.2026: тёмный рейл кабинета берёт тот же lockup с белыми буквами (пользователь: «текст сделай белым»).
  const onDark = readFileSync(new URL("../public/brand/evo-logo-on-dark.png", import.meta.url));
  assert.equal(onDark.readUInt32BE(16), 1843);
  assert.equal(onDark.readUInt32BE(20), 842);
  assert.match(component, /import evoLogoOnDark from "\.\.\/\.\.\/\.\.\/\.\.\/public\/brand\/evo-logo-on-dark\.png"/u);
  assert.match(component, /src=\{onDark \? evoLogoOnDark : evoLogo\}/u);
  assert.match(component, /alt="EVO Admissions"/u);
  assert.match(component, /height: "auto"/u);
});

test("role settings retain native disclosure and shell retains visible preview exit", () => {
  const shell = read("src/components/staff/AppShell.tsx");
  const roleSettings = read("src/components/staff/settings/StaffRolesSection.tsx");
  assert.match(roleSettings, /<details[^>]*data-testid="staff-role-preview"/u);
  assert.doesNotMatch(shell, /data-testid="staff-role-preview"/u);
  assert.match(shell, /data-testid="preview-active"[\s\S]*data-testid="preview-role-admin"/u);
  assert.match(css, /@media\s*\(prefers-reduced-motion: reduce\)/u);
  assert.match(css, /scroll-behavior: auto !important/u);
  assert.match(read("src/app/globals.css"), /--text-base:\s*16px/u);
});

test("directory filters reset native form state when applied URL filters change", () => {
  // «Студенты» work queue (2026-09-25): one queue toolbar. The search form is
  // keyed by the applied query, carries the view and filters as hidden
  // fields, and «Сбросить» (only when something is set) keeps the view.
  const toolbar = read("src/components/staff/queue/QueueToolbar.tsx");
  assert.match(toolbar, /<form key=\{search\.defaultValue\}/u);
  assert.match(toolbar, /Object\.entries\(search\.hidden\)\.map\(\(\[name, value\]\) => value \? <input key=\{name\} type="hidden" name=\{name\} value=\{value\} \/> : null\)/u);
  assert.match(toolbar, /\{resetHref \? \([\s\S]*Сбросить[\s\S]*\) : null\}/u);
  const students = read("src/components/staff/students/StudentsQueueHead.tsx");
  // The default view is not written into the address; the retired `section` is not written at all.
  assert.match(students, /view: params\.view !== params\.defaultView \? params\.view : null,/u);
  assert.doesNotMatch(students, /section:|params\.mode/u);
  assert.match(students, /resetHref=\{active \? studentsListHref\(params, \{ query: null, direction: null, curator: null, stage: null, sort: null \}\) : null\}/u);
  // The Sales list keeps the 078 parameters.
  const fallback = read("src/components/staff/students/StudentsDirectoryFallback.tsx");
  assert.match(fallback, /const baseHref = "\/profile";/u);
  assert.doesNotMatch(fallback, /section:|docsMode|withDocsSection/u);
  assert.match(fallback, /resetHref=\{active \? baseHref : null\}/u);
});

test("sales table scroll regions contain absolutely positioned screen-reader labels", () => {
  const sales = read("src/components/staff/SalesRegisterView.tsx");
  // Э4 (27.09.2026, «Отчёт продаж» без коробок): денежные итоги больше не лежат в прокручиваемой области -
  // это выровненная таблица с подписью и заголовками столбцов, она переносится вместе со страницей.
  // Правило прежнее для каждой оставшейся прокручиваемой области: имя, горизонтальная прокрутка и
  // положение (`relative`), иначе абсолютно позиционированные подписи для скринридера уходят за её край.
  assert.doesNotMatch(sales, /aria-label="Денежные итоги по валютам"/u, "the totals are no longer a scroll region");
  assert.match(sales, /<table className="[^"]*" data-testid="sales-money-table">\s*<caption className="sr-only">Стоимость, оплачено и остаток по валютам<\/caption>/u);
  const regions = [...sales.matchAll(/<div role="region" aria-label="([^"]+)"[^>]*className="([^"]+)"/gu)];
  assert.ok(regions.some(([, label]) => label === "Записи продаж"), "the records table is a named scroll region");
  for (const [, label, className] of regions) {
    const classes = className.split(/\s+/u);
    assert.ok(classes.includes("overflow-x-auto"), `horizontal scrolling: ${label}`);
    assert.ok(classes.includes("relative"), `positioned containing block: ${label}`);
  }
});

test("solid red stays for the main action and every selection shares one accent-weak style", () => {
  const rule = css.match(/\.v3-world \.v3-choice:is\(\[aria-current\]:not\(\[aria-current="false"\]\), \[aria-pressed="true"\], \[aria-expanded="true"\], \[role="tab"\]\[aria-selected="true"\]\) \{([^}]+)\}/u);
  assert.ok(rule, "one selected rule keyed on the announced state");
  assert.match(rule[1], /background-color: var\(--accent-weak\);/u);
  assert.match(rule[1], /color: var\(--accent-text\);/u);
  assert.doesNotMatch(rule[1], /var\(--accent\)|--on-accent/u);
  assert.ok(contrast("text-2", "accent-weak") >= 4.5, "secondary text inside a selected calendar card");
  assert.ok(contrast("surface", "text") >= 4.5, "dark neutral badge, solid pill and today marker");

  const selectable = [
    "src/components/staff/calendar/Calendar.tsx",
    "src/components/staff/calendar/grids.tsx",
    // Boards 25.09: segments and the filter toggle of both boards live in the
    // shared Board primitive. Э7 (27.09): the open-lead card of the sales board is
    // selected like a list row beside the shared side panel — aria-current and
    // surface-2 (tests/v3-e7-side-panel.test.mjs), not this tab/segment style.
    "src/components/staff/board/Board.tsx",
    "src/components/staff/board/BoardToolbar.tsx",
    // Э8.5 (28.09): the admissions board has no «Разделы поступления» choice any
    // more; its review queues left with EVO Docs (17.11.2026).
    // «Задачи» (25.09.2026): вкладки, фильтры и срок в диалоге — примитивы очереди.
    "src/components/staff/queue/QueueViewTabs.tsx",
    "src/components/staff/queue/FilterMenu.tsx",
    "src/components/staff/tasks/ComposerDeadlineField.tsx",
    "src/components/staff/MainHeader.tsx",
    "src/components/staff/profile/Profile.tsx",
    // «База знаний» (Э8.10, 28.09): дерево, «Вся база / Текущая папка», режим
    // редактора и вкладки досье — общий нейтральный выбор, без розового.
    "src/components/staff/knowledge/KnowledgeTree.tsx",
    "src/components/staff/knowledge/KnowledgeEditor.tsx",
    "src/components/staff/knowledge/KnowledgeDossiers.tsx",
    // «Заявки» (Э3, 27.09): выбор — вкладки очереди (QueueViewTabs) и «Ждут
    // разбора / Все» (BoardSegments), оба выше в этом списке.
    // «Студенты» (25.09.2026): срок в редакторе шага — тот же выбор, что в диалоге задачи.
    "src/components/staff/students/NextStepEditor.tsx",
  ];
  for (const path of selectable) {
    // «Сегодня» в календаре — не выбор, а маленькая красная заливка (правило плана редизайна, Э6).
    const source = read(path).replace('isToday ? "bg-accent text-on-accent"', "isToday ? TODAY_FILL");
    assert.match(source, /v3-choice/u, `${path} uses the shared selected style`);
    assert.doesNotMatch(source, /\?\s*"[^"]*\bbg-accent\b[^"]*\btext-on-accent\b/u, `${path} has no solid red selection`);
    assert.doesNotMatch(source, /border-b-2 border-accent/u, `${path} has no red underline selection`);
  }
  // A selected form template keeps a non-colour cue: the edge v3-choice recolours
  // and the 600 weight reaching the title (no weight fixed on the title itself).
  const forms = read("src/app/(staff)/universities/[id]/forms/page.tsx");
  assert.match(forms, /className="v3-choice [^"]*\bborder-l-2 border-transparent\b[^"]*"/u, "selected template has an edge, not only a tint");
  assert.doesNotMatch(forms, /text-sm font-medium">\{item\.title\}/u, "the title does not pin its own weight over v3-choice");

  const filterSubmits = [
    "src/components/staff/Inbox.tsx",
    "src/components/staff/MainHeader.tsx",
    // Э6: the catalogue applies its filters on change; «Найти» stays for a browser without scripts.
    "src/components/staff/universities/UniversityToolbar.tsx",
  ];
  for (const path of filterSubmits) {
    const source = read(path);
    // «Найти» — текстом кнопки или именем знака-лупы в поле (Inbox: 44 px без отдельной рамки).
    const labels = [...source.matchAll(/(?:Найти|Показать)\s*<\/button>|aria-label="Найти"/gu)];
    assert.ok(labels.length > 0, `${path} keeps its filter submit`);
    for (const label of labels) {
      // Текстовая кнопка: от `<button` до подписи. Знак-лупа: подпись стоит внутри тега, а класс идёт за ней, —
      // берём весь открывающий тег, иначе проверка пуста.
      const isAriaLabel = label[0].startsWith("aria-label");
      const end = isAriaLabel ? source.indexOf(">", label.index) + 1 : label.index;
      const button = source.slice(source.lastIndexOf("<button", label.index), end);
      assert.ok(button.length > 0 && (!isAriaLabel || /className=/u.test(button)), `${path}: the filter submit's opening tag is read`);
      assert.doesNotMatch(button, /\bbg-accent\b/u, `${path}: filter submit is secondary`);
    }
  }

  // The «⋯» menu of a checklist row (Э8.1): its items are quiet — none of them red or a bordered button.
  const documentRow = read("src/components/staff/profile/DocumentRow.tsx");
  assert.match(documentRow, /className=\{MENU_ITEM\}/u);
  assert.doesNotMatch(documentRow.match(/const MENU_ITEM = "([^"]+)";/u)?.[1] ?? "", /\bbg-accent\b|\bborder\b/u);
  assert.ok(documentRow.match(/const MENU_ITEM = "([^"]+)";/u), "the row menu item class is defined next to the menu");
  const notifications = read("src/components/staff/StaffNotifications.tsx");
  assert.doesNotMatch(notifications, /\bbg-accent\b/u);
  assert.match(notifications, /aria-label=\{count && count !== "0" \? `Уведомления: \$\{count\} непрочитанных` : "Уведомления"\}/u);
  // Pill — тот же вид, что у StatusChip (`.v3-chip`): один чип на весь CRM, без своей палитры и без «solid».
  const pill = read("src/components/staff/Pill.tsx");
  assert.match(pill, /className="v3-chip t-caption shrink-0" data-tone=\{tone\}/u);
  assert.doesNotMatch(pill, /solid|bg-fg|rounded-\[5px\]/u);
});

// Шрифтовые роли staff CRM (решение владельца 24.09.2026): Golos Text и
// JetBrains Mono остаются, текст получает одну из ролей `t-*` из staff.css.
const TYPE_ROLES = {
  "page-title": [24, 32, 600],
  "record-title": [20, 28, 600],
  section: [16, 24, 600],
  item: [14, 20, 600],
  body: [16, 24, 400],
  "body-compact": [14, 21, 400],
  label: [14, 20, 500],
  meta: [12, 16, 400],
  caption: [12, 16, 500],
  figure: [28, 32, 600],
};

// Эти v3-компоненты рендерит и Student portal. Портал тоже грузит staff.css
// (src/app/(portal)/layout.tsx) и оборачивает содержимое в .v3-world
// (components/portal/Shell.tsx), поэтому роль `t-*` сработала бы и там — но
// срез касается только staff CRM: чтобы портал не изменился визуально, эти
// файлы остаются на утилитах Tailwind.
const PORTAL_SHARED_FILES = [
  "src/components/staff/profile/CaseHelpPanel.tsx",
  "src/components/staff/profile/CaseHelpWorkspace.tsx",
  "src/components/staff/profile/CaseOperationsForms.tsx",
  "src/components/staff/profile/StudentProfileExportHistory.tsx",
  "src/components/staff/profile/UniversityFormExportPanel.tsx",
  "src/components/staff/settings/StaffDisclosure.tsx",
];

/** «WhatsApp» и «Командный чат» на весь экран (решения владельца 11.12.2026): заголовок страницы стоит сверху колонки списка размером раздела, шапки страницы нет. */
const LIST_COLUMN_H1_FILES = ["src/components/staff/inbox-next/InboxHeading.tsx", "src/components/staff/team-chat/TeamChatHeading.tsx"];

function staffCrmSources() {
  const files = ["src/components/ui.tsx"];
  for (const root of ["src/app/(staff)", "src/components/staff"]) {
    for (const entry of readdirSync(new URL(`../${root}`, import.meta.url), { recursive: true })) {
      if (/\.(tsx|ts|css)$/u.test(entry)) files.push(`${root}/${entry.split("\\").join("/")}`);
    }
  }
  return files.map((path) => [path, read(path)]);
}

const ROLE_CLASS = /(?<![\w-])t-(?:page-title|record-title|section|item|body|body-compact|label|meta|caption|figure)(?![\w-])/u;

test("type roles are defined once in staff.css on the staff shell and never below 12px", () => {
  assert.match(css, /@layer properties, theme, base, components, utilities;/u, "layer order matches Tailwind 4");
  for (const [role, [size, leading, weight]] of Object.entries(TYPE_ROLES)) {
    assert.match(css, new RegExp(`--type-${role}: ${size}px;`, "u"), `--type-${role} token`);
    assert.match(css, new RegExp(`--type-${role}-leading: ${leading}px;`, "u"), `--type-${role}-leading token`);
    const rule = [...css.matchAll(new RegExp(`\\.v3-world \\.t-${role} \\{([^}]+)\\}`, "gu"))];
    assert.equal(rule.length, 1, `.t-${role} is defined exactly once`);
    assert.match(rule[0][1], new RegExp(`font-size: var\\(--type-${role}\\);`, "u"));
    assert.match(rule[0][1], new RegExp(`line-height: var\\(--type-${role}-leading\\);`, "u"));
    assert.match(rule[0][1], new RegExp(`font-weight: ${weight};`, "u"));
  }
  const components = css.slice(css.indexOf("@layer components {"));
  assert.ok(components.indexOf(".v3-world .t-page-title") > 0, "roles live in the components layer");
  assert.match(css, /\.v3-world \.t-figure \{[^}]*font-variant-numeric: tabular-nums;/u, "figures use Golos tabular digits");
  for (const [, px] of css.matchAll(/--type-[a-z-]+: (\d+)px;/gu)) assert.ok(Number(px) >= 12, `role token ${px}px`);
  assert.match(read("src/app/globals.css"), /--text-2xs:\s*11px;/u, "the shared portal scale keeps its value");
});

test("staff CRM sources use the role system: no text below 12px, no caps labels, one page-title role", () => {
  const failures = [];
  const fail = (path, message) => failures.push(`${path}: ${message}`);
  for (const [path, source] of staffCrmSources()) {
    if (path.endsWith(".css")) {
      for (const [, value, unit] of source.matchAll(/font-size:\s*([\d.]+)(px|rem|em)\b/gu)) {
        if (Number(value) * (unit === "px" ? 1 : 16) < 12) fail(path, `font-size ${value}${unit}`);
      }
      if (/letter-spacing:\s*0?\.\d|text-transform:\s*uppercase/u.test(source)) fail(path, "caps or positive tracking");
      continue;
    }
    if (/\btext-2xs\b/u.test(source)) fail(path, "text-2xs (11px)");
    if (/\btext-\[(?:\d|1[01])(?:\.\d+)?px\]/u.test(source)) fail(path, "arbitrary text size below 12px");
    if (/\btext-md\b/u.test(source)) fail(path, "text-md duplicates text-base");
    if (/\bfont-(?:bold|extrabold|black)\b/u.test(source)) fail(path, "weight above 600");
    if (/\btracking-(?:wide|wider|widest|\[0?\.\d)/u.test(source)) fail(path, "positive letter-spacing");
    if (/\btext-(?:2xl|3xl)\b/u.test(source)) fail(path, "title size outside the page-title role");
    if (/fontSize=(?:"|\{)(?:\d|1[01])(?:"|\})/u.test(source)) fail(path, "SVG text below 12px");
    const uppercase = [...source.matchAll(/\buppercase\b/gu)].length;
    const inputTransform = path === "src/components/staff/profile/ProfileSalesTransition.tsx"
      ? [...source.matchAll(/cn\(inputCls, "uppercase"\)/gu)].length : 0;
    if (uppercase > inputTransform) fail(path, "uppercase label (only the currency input value may be uppercased)");
    if (PORTAL_SHARED_FILES.includes(path)) continue;
    for (const heading of source.matchAll(/<(h[1-6])\b([^>]*)>/gu)) {
      const [, level, attributes] = heading;
      if (/className=(?:"[^"]*|\{`[^`]*)\btext-(?:xs|sm|base|lg|xl)\b/u.test(attributes)) fail(path, `${level} sizes itself instead of using a role`);
      if (level === "h1" && !LIST_COLUMN_H1_FILES.includes(path) && !/className=(?:"[^"]*|\{`[^`]*)\bt-page-title\b/u.test(attributes)) fail(path, "h1 without t-page-title");
    }
  }
  assert.deepEqual(failures, []);

  const ui = read("src/components/ui.tsx");
  assert.match(ui, /<h1 className="t-page-title [^"]*">/u, "PageHeader carries the shared page-title role");
  assert.match(ui, /<span className="font-normal tabular-nums text-fg-3">\{count\}<\/span>/u, "page counter uses Golos tabular digits");
  assert.match(ui, /eyebrow \? \(\s*<h3 className="t-section /u, "compact card title is a section heading, not 11px caps");
  assert.match(ui, /export const fieldLabelCls = "mb-1 block t-label text-fg-2";/u);
  assert.match(ui, /export const labelCls = "mb-1 block text-xs font-medium text-fg-2";/u, "auth/Student label unchanged");
  for (const path of ["src/components/staff/MetricCard.tsx"]) {
    const source = read(path);
    assert.match(source, /\bt-figure\b/u, `${path} KPI uses t-figure`);
    assert.doesNotMatch(source, /font-mono/u, `${path} KPI is not monospace`);
  }
  assert.match(read("src/components/staff/team-chat/TeamChat.tsx"), /<h1 className=\{`t-page-title \$\{styles\.channelTitle\}`\}>/u);

  // График «Динамики по дням» (26.09.2026): поле растягивается на ширину
  // контейнера без прокрутки и без минимальной ширины, линии не меняют толщину,
  // а подписи осей — HTML-роль t-meta (12 px) при любой ширине; чернила, не красный.
  const trend = read("src/components/staff/TrendChart.tsx");
  assert.match(trend, /viewBox="0 0 100 100" preserveAspectRatio="none"/u);
  assert.doesNotMatch(trend, /min-w-\[\d+px\]|overflow-x-auto/u, "no fixed minimum width, no horizontal scroll");
  assert.ok((trend.match(/vectorEffect="non-scaling-stroke"/gu)?.length ?? 0) >= 2, "grid and series keep their stroke width");
  assert.equal(trend.match(/className="relative h-(?:44|6) t-meta tabular-nums text-fg-3"/gu)?.length, 2, "both axes use the 12px meta role");
  assert.doesNotMatch(trend, /fontSize=|<text\b/u, "no SVG text that scales with the chart");
  assert.doesNotMatch(trend, /--accent|bg-accent|linearGradient/u, "the chart is ink, not red");
  assert.doesNotMatch(read("src/components/staff/Funnel.tsx"), /\bbg-accent\b/u, "funnel bars and dots are ink, not red");

  // Подпись настоящего поля или фильтра — t-label (14 px), даже в строке с
  // контролом; t-caption остаётся подписям данных: колонкам, терминам, чипам.
  // Boards 25.09: filter selects of both boards share NavigateSelect, whose
  // label is t-label; the search field is named «Поиск» for assistive tech.
  const toolbar = read("src/components/staff/board/BoardToolbar.tsx");
  assert.match(toolbar, /<label className="t-label [^"]*">\s*\{label\}\s*<select/u, "board filter label");
  const pipelinePage = read("src/app/(staff)/pipeline/page.tsx");
  // 15.11.2026: фильтры воронки — в панели «Фильтры», как на «Студентах»; раздел так и называется «Ответственный».
  assert.match(pipelinePage, /label: "Ответственный"/u, "pipeline «Ответственный» filter label");
  assert.match(read("src/components/staff/board/Board.tsx"), /<span className="sr-only">Поиск<\/span>/u, "board search is named");
  // Э6: one 44 px toolbar row — the field names are labels for the screen reader, the values say what is chosen.
  const catalogue = read("src/components/staff/universities/UniversityToolbar.tsx");
  for (const name of ["Название университета", "Страна", "Уровень"]) {
    assert.match(catalogue, new RegExp(`<span className="t-label sr-only">${name}</span>`, "u"), `university «${name}» filter label`);
  }
  assert.match(read("src/components/staff/inbox/InboxMessageMedia.tsx"),
    /<label className="t-label flex flex-col gap-1">\s*<span>Документ в деле студента<\/span>/u);

  for (const path of PORTAL_SHARED_FILES) {
    assert.doesNotMatch(read(path), ROLE_CLASS, `${path} is shared with the portal and keeps its Tailwind utilities`);
  }

  // «Студенты» (рабочая очередь, 25.09.2026) — на тех же ролях: заголовок
  // группы по сроку — t-item, шапка таблицы — t-caption, имя — t-item, строка
  // «направление · уровень» — t-meta. Числа — табличные цифры Golos,
  // JetBrains Mono — только даты срока и замещения куратора.
  const caseTable = read("src/components/staff/students/StudentsQueueTable.tsx");
  assert.match(caseTable, /const HEAD = "[^"]*\bt-caption text-fg-2\b[^"]*";/u);
  // Э8.11: имя — до двух строк, не многоточие.
  assert.match(caseTable, /className="line-clamp-2 break-words t-item text-fg before:absolute before:inset-0/u);
  assert.match(caseTable, /<span className="block truncate t-meta text-fg-2" title=\{meta\}>/u);
  // The due band is opaque over its full height and owns its hairline (25.09 finish review).
  // С колонкой выбора заголовок оставляет справа место «Выбрать» на телефоне (`max-sm:pe-24`).
  assert.match(caseTable, /className=\{`flex flex-wrap items-baseline gap-x-1\.5 border-b border-border bg-bg py-1\.5 ps-3 text-start t-item\$\{select \? " max-sm:pe-24" : ""\}`\}/u);
  assert.match(caseTable, /<span className="font-normal tabular-nums text-fg-3">· \{band\.count\}<\/span>/u);
  // Dates only — the due day and, when sorted by update, «обн. ДД.ММ» — share one mono constant.
  assert.equal(caseTable.match(/\bfont-mono\b/gu)?.length, 1, "one mono class for the row's dates");
  assert.match(caseTable, /const DATE = "font-mono tabular-nums";/u);
  assert.equal(caseTable.match(/className=\{`?\$?\{?DATE\b/gu)?.length, 2, "the due <time> and the update <time>");
  for (const path of ["src/components/staff/students/StudentsQueueHead.tsx", "src/components/staff/queue/QueueViewTabs.tsx", "src/components/staff/queue/FilterMenu.tsx"]) {
    assert.doesNotMatch(read(path), /font-mono/u, `${path}: counts are Golos tabular digits`);
  }
  const coveragePanel = read("src/components/staff/profile/CuratorCoveragePanel.tsx");
  // Since 25.09 the coverage heading is the record heading of the queue panel;
  // Э7: it is the header of the shared side panel (t-record-title), which names the section.
  assert.match(coveragePanel, /<section id="curator-coverage" aria-labelledby="curator-coverage-title"/u);
  assert.match(read("src/components/staff/students/CuratorWorkloadView.tsx"), /headingId="curator-coverage-title"\s+title=\{subject\.name\}/u);
  assert.doesNotMatch(coveragePanel, /font-mono/u, "workload counts are Golos tabular digits");
  assert.match(read("src/components/staff/profile/CoverageDueTime.tsx"), /className="whitespace-nowrap font-mono tabular-nums"/u);
  for (const path of ["src/components/staff/profile/CuratorCoveragePanel.tsx", "src/components/staff/profile/CuratorCoverageForm.tsx"]) {
    assert.doesNotMatch(read(path), /\blabelCls\b/u, `${path} field labels use fieldLabelCls (t-label)`);
  }
});
