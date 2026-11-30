// Раздел из оглавления открывается с начала: какие действия сводят стек раздела к корню и где искать навигатор вкладок.
import { sectionResetActions, tabsStateOf } from "@/shell/open-section";

const stack = (key: string, names: string[]) => ({ key, routes: names.map((name, index) => ({ key: `${name}-${index}`, name })) });
const tabs = (routes: { name: string; state?: unknown }[]) => ({ type: "tab", routes });

describe("стек раздела к корню", () => {
  it("урок поверх списка: один POP_TO_TOP в стек раздела", () => {
    expect(sectionResetActions(tabs([{ name: "english", state: stack("en", ["index", "lesson/[id]"]) }]), "english")).toEqual([{ type: "POP_TO_TOP", target: "en" }]);
  });

  it("вошли снаружи без списка (урок один в стеке): урок заменяется списком", () => {
    expect(sectionResetActions(tabs([{ name: "csca", state: stack("cs", ["lesson/[lessonId]"]) }]), "csca")).toEqual([
      { type: "REPLACE", payload: { name: "index" }, source: "lesson/[lessonId]-0", target: "cs" },
    ]);
  });

  it("стек уже у корня, стека нет, раздела нет: ничего", () => {
    expect(sectionResetActions(tabs([{ name: "english", state: stack("en", ["index"]) }]), "english")).toEqual([]);
    expect(sectionResetActions(tabs([{ name: "payments" }]), "payments")).toEqual([]);
    expect(sectionResetActions(tabs([]), "english")).toEqual([]);
    expect(sectionResetActions(null, "english")).toEqual([]);
  });
});

describe("навигатор вкладок над экраном", () => {
  it("у экрана вкладки - он сам, у экрана в стеке - на уровень выше, без вкладок - null", () => {
    const tabState = tabs([{ name: "study" }]);
    const tabNav = { getState: () => tabState, getParent: () => undefined, dispatch: () => undefined };
    expect(tabsStateOf(tabNav)).toBe(tabState);
    const stackNav = { getState: () => ({ type: "stack", routes: [] }), getParent: () => tabNav, dispatch: () => undefined };
    expect(tabsStateOf(stackNav)).toBe(tabState);
    expect(tabsStateOf({ getState: () => ({ type: "stack", routes: [] }), dispatch: () => undefined })).toBeNull();
    expect(tabsStateOf(undefined)).toBeNull();
  });
});
