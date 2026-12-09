import {
  FROM_HOME,
  SECTIONS,
  TAB_ORDER,
  activeTabOf,
  fromHome,
  hasTabBar,
  hubBackTarget,
  isAllowed,
  isBackSection,
  isInboxPath,
  sectionBackTab,
  tabIdsFor,
  tabOfPath,
  withFromHome,
} from "@/shell/sections";

describe("разделы по уровню (Shell.tsx веба, #1355)", () => {
  it("assisted: пять вкладок капсулы - Главная, Документы, Чаты, Учёба, Ещё (новый вид, 30.11.2026)", () => {
    expect(tabIdsFor("assisted")).toEqual(["home", "documents", "messages", "study", "more"]);
    expect(TAB_ORDER).toEqual(["home", "documents", "messages", "study", "more"]);
    expect(hasTabBar("assisted")).toBe(true);
  });
  it("«Поступления» как раздела нет", () => {
    expect(SECTIONS.map((s) => s.id as string)).not.toContain("overview");
  });
  it("approved: три вкладки - Главная, Учёба, Ещё; Документы, Оплата и Входящие закрыты", () => {
    expect(tabIdsFor("approved")).toEqual(["home", "study", "more"]);
    expect(hasTabBar("approved")).toBe(true);
    for (const id of ["documents", "payments", "messages"] as const) expect(isAllowed(id, "approved")).toBe(false);
  });
  it("assisted видит всё, approved - всё кроме Документов, Оплаты и Входящих", () => {
    expect(SECTIONS.filter((s) => isAllowed(s.id, "assisted"))).toHaveLength(SECTIONS.length);
    expect(SECTIONS.filter((s) => isAllowed(s.id, "approved")).map((s) => s.id)).toEqual(["home", "universities", "professions", "english", "csca", "chinese", "tests", "profile"]);
  });
  it("CSCA по уровню доступна обоим: от страны зависит только карточка в «Учёбе», сам раздел закрывает охранник маршрута", () => {
    expect(isAllowed("csca", "approved")).toBe(true);
    expect(isAllowed("csca", "assisted")).toBe(true);
  });
  it("вкладка по пути: разделы «Учёбы» и «Ещё» подсвечивают свою вкладку", () => {
    expect(tabOfPath("/")).toBe("home");
    expect(tabOfPath("/home")).toBe("home");
    expect(tabOfPath("/documents")).toBe("documents");
    expect(tabOfPath("/messages/chat")).toBe("messages");
    // «Университеты» - раздел «Учёбы», а не «Ещё» (замечание шефа 02.12.2026).
    for (const path of ["/study", "/english", "/english/lesson/1", "/csca", "/chinese", "/tests/career", "/universities", "/universities/cn"]) expect(tabOfPath(path)).toBe("study");
    for (const path of ["/more", "/payments", "/professions", "/professions/evi", "/profile"]) expect(tabOfPath(path)).toBe("more");
    for (const path of ["/application", "/preparations/1", "/preparations/recovery"]) expect(tabOfPath(path)).toBe("home");
  });
});

describe("«Назад» Android с раздела оглавления (новый вид, 30.11.2026)", () => {
  const routes = (nested?: unknown) => [
    { key: "home-k", name: "home" },
    { key: "study-k", name: "study" },
    { key: "more-k", name: "more" },
    { key: "english-k", name: "english", state: nested },
    { key: "payments-k", name: "payments" },
    { key: "documents-k", name: "documents" },
    { key: "application-k", name: "application" },
  ];
  it("корень раздела «Учёбы» и «Ещё» - в оглавление", () => {
    expect(hubBackTarget(routes(), 3)).toBe("study-k");
    expect(hubBackTarget(routes({ index: 0, routes: [{ name: "index" }] }), 3)).toBe("study-k");
    expect(hubBackTarget(routes(), 4)).toBe("more-k");
  });
  it("в стеке раздела есть куда вернуться, сами оглавления, вкладки и экраны «Главной» - решает навигатор", () => {
    expect(hubBackTarget(routes({ index: 1, routes: [{ name: "index" }, { name: "lesson" }] }), 3)).toBeNull();
    for (const index of [0, 1, 2, 5]) expect(hubBackTarget(routes(), index)).toBeNull();
    expect(hubBackTarget(routes(), 9)).toBeNull();
  });
  it("анкета (открывается только с «Главной») - на «Главную»", () => {
    expect(hubBackTarget(routes(), 6)).toBe("home-k");
  });
});

describe("откуда открыт раздел (QA 30.11.2026, UX P1-3, код P1-2/P1-3): одно правило для «Назад», строки «‹ …» и подсветки вкладки", () => {
  const stack = (names: readonly (string | readonly [string, Record<string, string>])[], index = names.length - 1) => ({
    index,
    routes: names.map((entry, at) => (typeof entry === "string" ? { key: `${entry}-${at}`, name: entry } : { key: `${entry[0]}-${at}`, name: entry[0], params: entry[1] })),
  });
  const at = (name: string, extra: Record<string, unknown> = {}) => [
    { key: "home-k", name: "home" },
    { key: "study-k", name: "study" },
    { key: "more-k", name: "more" },
    { key: `${name}-k`, name, ...extra },
  ];

  it("метка `from=home`: только значение «home» читается как заход с «Главной»", () => {
    expect(fromHome({ from: FROM_HOME })).toBe(true);
    for (const params of [{ from: "chats" }, { from: "study" }, { from: undefined }, {}, null, undefined, "home"]) expect(fromHome(params)).toBe(false);
  });

  it("метку ставят только переходам в раздел с возвратом: оплата, вузы, профессии, английский, CSCA, тесты, профиль, анкета", () => {
    for (const path of ["/payments", "/universities", "/universities/abc", "/universities/country/cn?view=map", "/professions", "/english", "/csca", "/csca?view=lessons", "/tests/orvis92", "/profile", "/application"]) expect(isBackSection(path)).toBe(true);
    for (const path of ["/home", "/home?list=programs", "/documents?focus=1", "/messages/chat", "/messages/updates", "/study", "/more", "/preparations/1", "/"]) expect(isBackSection(path)).toBe(false);
  });

  it("экраны «Чатов» тоже получают метку с «Главной» (но вкладку она не меняет): беседа, лента, решения", () => {
    for (const path of ["/messages", "/messages/chat", "/messages/updates", "/messages/reply/abc", "/messages/document-decision/x?y=1"]) expect(isInboxPath(path)).toBe(true);
    for (const path of ["/home", "/documents", "/payments", "/study", "/messagesX", "/"]) expect(isInboxPath(path)).toBe(false);
    // метка у «Чатов» не делает «Главную» горящей: у них нет возврата на «Главную» (`BACK_SECTIONS`)
    expect(isBackSection("/messages/updates")).toBe(false);
    expect(activeTabOf([{ key: "messages-k", name: "messages", params: { from: "home" } }], 0)).toBe("messages");
  });

  it("метка добавляется после существующих параметров и до `#`; повторная не ставится", () => {
    expect(withFromHome("/payments")).toBe("/payments?from=home");
    expect(withFromHome("/csca?view=lessons")).toBe("/csca?view=lessons&from=home");
    expect(withFromHome("/csca?view=lessons&at=5")).toBe("/csca?view=lessons&at=5&from=home");
    expect(withFromHome("/universities/abc#top")).toBe("/universities/abc?from=home#top");
    expect(withFromHome("/payments?from=home")).toBe("/payments?from=home");
  });

  it("куда ведёт «Назад» с входа в раздел: оглавление раздела, с «Главной» - «Главная», у анкеты оглавления нет", () => {
    expect(sectionBackTab("payments", {})).toBe("more");
    expect(sectionBackTab("universities", { from: "chats" })).toBe("study");
    expect(sectionBackTab("english", undefined)).toBe("study");
    expect(sectionBackTab("tests", {})).toBe("study");
    for (const section of ["payments", "universities", "professions", "english", "csca", "tests", "profile"]) expect(sectionBackTab(section, { from: "home" })).toBe("home");
    expect(sectionBackTab("application", {})).toBe("home");
    for (const section of ["home", "documents", "messages", "study", "more", "preparations"]) expect(sectionBackTab(section, { from: "home" })).toBeNull();
  });

  it("подсветка: раздел, открытый с «Главной», оставляет горящей «Главную» (лист и стек), без метки горит «Ещё» или «Учёба»", () => {
    expect(activeTabOf(at("payments", { params: { from: "home" } }), 3)).toBe("home");
    expect(activeTabOf(at("payments"), 3)).toBe("more");
    expect(activeTabOf(at("universities", { state: stack([["index", {}], ["[id]", { id: "a", from: "home" }]]) }), 3)).toBe("home");
    // глубже по стеку метки нет у верхнего экрана, но заход начат с «Главной»: «Главная» не гаснет
    expect(activeTabOf(at("universities", { state: stack([["[id]", { id: "a", from: "home" }], "country/[code]/index"]) }), 3)).toBe("home");
    expect(activeTabOf(at("universities", { state: stack(["index", "country/[code]/index"]) }), 3)).toBe("study");
    expect(activeTabOf(at("english", { state: stack(["index", "lesson/[id]"]) }), 3)).toBe("study");
    // стек ещё не разложен: первый экран лежит в параметрах вкладки
    expect(activeTabOf(at("universities", { params: { screen: "[id]", params: { id: "a", from: "home" } } }), 3)).toBe("home");
    // вкладки, у которых метки быть не может, остаются собой
    expect(activeTabOf([{ key: "documents-k", name: "documents", params: { from: "home" } }], 0)).toBe("documents");
    expect(activeTabOf(at("application"), 3)).toBe("home");
    expect(activeTabOf([], 0)).toBe("home");
  });

  it("«Назад» Android: с экрана-входа, открытого с «Главной», - на «Главную»; в любой глубине раздела, открытого из оглавления, решает навигатор", () => {
    expect(hubBackTarget(at("payments", { params: { from: "home" } }), 3)).toBe("home-k");
    expect(hubBackTarget(at("payments"), 3)).toBe("more-k");
    // вуз из избранного: стек [список, карточка] - вход карточка, под ней остаток прошлого захода
    expect(hubBackTarget(at("universities", { state: stack([["index", {}], ["[id]", { id: "a", from: "home" }]]) }), 3)).toBe("home-k");
    // глубже входа: экран без метки - возвращает навигатор
    expect(hubBackTarget(at("universities", { state: stack([["[id]", { id: "a", from: "home" }], "country/[code]/index"]) }), 3)).toBeNull();
    expect(hubBackTarget(at("universities", { state: stack(["country/[code]/index", "[id]"]) }), 3)).toBeNull();
    expect(hubBackTarget(at("universities", { state: stack(["country/[code]/index"]) }), 3)).toBe("study-k");
    // стек ещё не разложен (первый переход): метка в параметрах вкладки
    expect(hubBackTarget(at("universities", { params: { screen: "[id]", params: { id: "a", from: "home" } } }), 3)).toBe("home-k");
  });
});
