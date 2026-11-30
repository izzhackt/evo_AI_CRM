import { hubBackTarget, SECTIONS, TAB_ORDER, allowedFor, hasTabBar, isAllowed, menuFor, tabIdsFor, tabOfPath } from "@/shell/sections";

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
  it("assisted видит всё, approved — всё кроме Документов, Оплаты и Входящих", () => {
    expect(allowedFor("assisted")).toHaveLength(SECTIONS.length);
    expect(allowedFor("approved").map((s) => s.id)).toEqual(["home", "universities", "professions", "english", "csca", "tests", "profile"]);
  });
  it("CSCA в меню только при выборе «Китай»; доступ по уровню от страны не зависит", () => {
    const ids = (china: boolean) => menuFor("assisted", china).flatMap((b) => b.sections.map((s) => s.id));
    expect(ids(true)).toContain("csca");
    expect(ids(false)).not.toContain("csca");
    expect(ids(false)).toEqual(ids(true).filter((id) => id !== "csca"));
    expect(menuFor("approved", false).flatMap((b) => b.sections.map((s) => s.id))).toEqual(["home", "universities", "professions", "english", "tests", "profile"]);
    expect(isAllowed("csca", "approved")).toBe(true);
  });
  it("меню: группы «Выбор» и «Учёба», Профиль последним; «Оплата» в меню", () => {
    const blocks = menuFor("assisted", true);
    expect(blocks.map((b) => b.group)).toEqual([null, "choice", "prep", null]);
    expect(blocks[0]?.sections.map((s) => s.id)).toEqual(["home", "documents", "payments", "messages"]);
    expect(blocks[3]?.sections.map((s) => s.id)).toEqual(["profile"]);
    expect(menuFor("approved", true)[0]?.sections.map((s) => s.id)).toEqual(["home"]);
  });
  it("вкладка по пути: разделы «Учёбы» и «Ещё» подсвечивают свою вкладку", () => {
    expect(tabOfPath("/")).toBe("home");
    expect(tabOfPath("/home")).toBe("home");
    expect(tabOfPath("/documents")).toBe("documents");
    expect(tabOfPath("/messages/chat")).toBe("messages");
    for (const path of ["/study", "/english", "/english/lesson/1", "/csca", "/tests/career"]) expect(tabOfPath(path)).toBe("study");
    for (const path of ["/more", "/payments", "/universities/cn", "/professions", "/professions/evi", "/profile"]) expect(tabOfPath(path)).toBe("more");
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
    expect(hubBackTarget(routes({ index: 0 }), 3)).toBe("study-k");
    expect(hubBackTarget(routes(), 4)).toBe("more-k");
  });
  it("в стеке раздела есть куда вернуться, сами оглавления, вкладки и экраны «Главной» - решает навигатор", () => {
    expect(hubBackTarget(routes({ index: 1 }), 3)).toBeNull();
    for (const index of [0, 1, 2, 5, 6]) expect(hubBackTarget(routes(), index)).toBeNull();
    expect(hubBackTarget(routes(), 9)).toBeNull();
  });
});
