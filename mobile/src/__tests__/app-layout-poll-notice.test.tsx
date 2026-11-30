// Карточка «Не удалось обновить уведомления» в НАСТОЯЩЕЙ раскладке кабинета (`(app)/_layout.tsx`, настоящий expo-router, настоящая
// верхняя полоса и панель вкладок). QA#2, D4: плавающая карточка (absolute, 320 pt, ниже полосы) закрывала верх экрана - блок сбоя
// теста («Повторить сохранение», «Выйти без сохранения») встаёт наверху прокрутки ровно под ней, и нажатия попадали в карточку.
// Jest не считает раскладку, поэтому проверяется то, из чего она следует: карточка стоит в потоке той же колонки, что полоса и
// вкладки, ДО них и не вложена ни в один экран. Колонка раскладывает детей друг под другом: всё, что ниже карточки, начинается
// под ней, и закрыть верх прокрутки ей нечем. Сбой опроса даёт карточку сразу и там, где тест уже показывает свой блок сбоя.
import { router } from "expo-router";
import { act, fireEvent, renderRouter, screen } from "expo-router/testing-library";
import { type ComponentType, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaInsetsContext, SafeAreaProvider } from "react-native-safe-area-context";

import * as AppLayoutModule from "@/app/(app)/_layout";
import PreparationsLayout from "@/app/(app)/preparations/_layout";
import { LangProvider } from "@/i18n/LangProvider";
import type { RpcTransport } from "@/lib/rpc";
import { SECTIONS } from "@/shell/sections";
import { reportUpdatePromptVisible } from "@/shell/update-prompt-visibility";
import { ThemeProvider } from "@/theme/ThemeProvider";

jest.mock("@/lib/focus", () => jest.requireActual("@/lib/focus"));
const mockSession: { state: unknown; signOut: jest.Mock } = { state: null, signOut: jest.fn() };
const mockPoll = { failed: false, retry: jest.fn() };
const mockTransport: RpcTransport = async () => ({ data: null, error: { code: "42883" }, status: 404 });
jest.mock("@/session/SessionProvider", () => ({ useSession: () => mockSession }));
jest.mock("@/config", () => ({ getConfig: () => ({ portalBaseUrl: "https://portal.example.test" }) }));
jest.mock("@/lib/supabase", () => ({ getSupabase: () => ({}), platformTransport: () => (...args: Parameters<RpcTransport>) => mockTransport(...args) }));
jest.mock("@/api/PortalPoll", () => ({
  PortalPoll: ({ children }: { children: unknown }) => children,
  usePortalUnread: () => 0,
  usePokePoll: () => () => undefined,
  usePortalPollFailure: () => mockPoll,
}));
jest.mock("@/features/universities/IndexWarmup", () => ({ UniversityIndexWarmup: () => null }));
jest.mock("@/features/learning/csca/useCscaAccess", () => ({ useCscaAccess: () => ({ available: false }) }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
function Wrapper({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <LangProvider initial="ru">{children}</LangProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const signedIn = {
  kind: "active",
  session: {
    authority: { authUserId: "student-a", profileId: "p", membershipId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", organizationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", displayName: "Тест Студентов", platformRole: "student", platformAccessVersion: 1 },
    portalCase: { id: "33333333-3333-4333-8333-333333333333", studentDisplayName: "Тест Студентов", targetCountry: null, caseState: "active", portalActivatedAt: "2026-11-01T00:00:00Z" },
    tier: "assisted",
  },
};

const onTopControl = jest.fn();
/** Экран с прокруткой, у которой наверху управляющий элемент: как блок сбоя теста, который прокручивают к верху. */
function HomeWithScroll() {
  return (
    <ScrollView testID="home-scroll">
      <Pressable testID="top-control" onPress={onTopControl}>
        <Text testID="route-home">верх прокрутки</Text>
      </Pressable>
    </ScrollView>
  );
}
const marker = (name: string) =>
  function Marker() {
    return <Text testID={`route-${name}`}>{name}</Text>;
  };
type Mod = ComponentType | Record<string, unknown>;
// expo-router в тестах ставит свою безопасную зону с нулевыми отступами (`ExpoRoot`, INITIAL_METRICS), поэтому оболочка получает
// отступы телефона с вырезом прямо над собой.
const PhoneInsets = { top: 47, left: 0, right: 0, bottom: 34 };
const AppLayout = AppLayoutModule.default;
function LayoutOnPhone() {
  return (
    <SafeAreaInsetsContext.Provider value={PhoneInsets}>
      <AppLayout />
    </SafeAreaInsetsContext.Provider>
  );
}
function files(): Record<string, Mod> {
  return {
    "(app)/_layout": { ...AppLayoutModule, default: LayoutOnPhone } as unknown as Mod,
    "(app)/home": HomeWithScroll,
    ...Object.fromEntries(SECTIONS.filter((section) => section.id !== "home").map((section) => [`(app)/${section.id}`, marker(section.id)])),
    "(app)/application": marker("application"),
    "(app)/preparations/_layout": PreparationsLayout,
    "(app)/preparations/[applicationId]": marker("preparations"),
    "(app)/preparations/recovery": marker("recovery"),
  };
}
const mount = () => {
  mockSession.state = signedIn;
  return renderRouter(files() as never, { initialUrl: "/home", wrapper: Wrapper });
};

type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };
const rootOf = (): Json[] => {
  const json = screen.toJSON() as unknown as Json | Json[] | null;
  return json === null ? [] : Array.isArray(json) ? json : [json];
};
/** Путь из индексов детей до узла с этим testID (по порядку в дереве): путь короче или раньше = выше и раньше в потоке. */
function pathTo(testID: string): number[] | null {
  const walk = (nodes: readonly (Json | string)[], trail: number[]): number[] | null => {
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (typeof node === "string") continue;
      const here = [...trail, index];
      if (node.props?.testID === testID) return here;
      const inner = walk(node.children ?? [], here);
      if (inner) return inner;
    }
    return null;
  };
  return walk(rootOf(), []);
}
function nodeAt(path: readonly number[]): Json {
  let nodes: readonly (Json | string)[] = rootOf();
  let node: Json | undefined;
  for (const index of path) {
    node = nodes[index] as Json;
    nodes = node.children ?? [];
  }
  return node as Json;
}
/** Свой отступ сверху у ближайшего предка (обёртка экрана вкладки, `sceneStyle`): безопасная зона у каждого экрана своя. */
function paddingAbove(testID: string): number | undefined {
  const path = pathTo(testID);
  if (!path) return undefined;
  for (let depth = path.length - 1; depth > 0; depth -= 1) {
    const style = StyleSheet.flatten(nodeAt(path.slice(0, depth)).props.style as never) as { paddingTop?: unknown } | undefined;
    if (typeof style?.paddingTop === "number") return style.paddingTop;
  }
  return undefined;
}
/** Карточка сообщает свою высоту после раскладки (`top-chrome.ts`); Jest раскладку не считает, поэтому её событие шлёт тест. */
const layoutCard = () => act(async () => fireEvent(screen.getByTestId("poll-failure-anchor"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 47 + 52 } } }));
const cardTopPadding = () => (StyleSheet.flatten(screen.getByTestId("poll-failure-anchor").props.style) as { paddingTop?: number }).paddingTop;
const commonPrefix = (a: readonly number[], b: readonly number[]) => {
  const out: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length) && a[i] === b[i]; i += 1) out.push(a[i]!);
  return out;
};
/** `a` раньше `b` в потоке одной колонки: после общего предка их ветки - братья, и ветка `a` стоит раньше. */
function precedes(a: readonly number[], b: readonly number[]): boolean {
  const common = commonPrefix(a, b).length;
  return common < a.length && common < b.length && a[common]! < b[common]!;
}

beforeEach(() => {
  mockPoll.failed = false;
  onTopControl.mockClear();
  reportUpdatePromptVisible(false);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("карточка сбоя опроса в раскладке кабинета (QA#2, D4)", () => {
  it("сбой опроса: карточка у верха с отступом безопасной зоны, затем вкладки; карточка не вложена в экран и стоит в той же колонке", async () => {
    mockPoll.failed = true;
    await mount();
    const card = pathTo("poll-failure-anchor");
    const screenContent = pathTo("top-control");
    expect(card && screenContent).toBeTruthy();
    expect(precedes(card!, screenContent!)).toBe(true);
    expect(cardTopPadding()).toBe(47);
    // карточка и ветка с экранами - братья в одной колонке (общий предок, а не «карточка внутри экрана»)
    const column = commonPrefix(card!, screenContent!);
    expect(card!.length).toBe(column.length + 1);
    const columnStyle = StyleSheet.flatten(nodeAt(column).props.style as never) as { flexDirection?: string; flex?: number } | undefined;
    expect(columnStyle?.flexDirection ?? "column").toBe("column");
    expect(columnStyle?.flex).toBe(1);
    const cardStyle = StyleSheet.flatten(screen.getByTestId("poll-failure-anchor").props.style) as { position?: string };
    expect(cardStyle.position).not.toBe("absolute");
    // Ветка с экранами (контейнер вкладок) - второй брат в той же колонке: тоже в потоке и занимает остаток высоты. Поставь её поверх
    // (absolute), она не сдвигалась бы вниз вслед за карточкой, и карточка снова закрывала бы верх экрана (ревью #1590, мелочь).
    const tabs = nodeAt([...column, screenContent![column.length]!]);
    const tabsStyle = StyleSheet.flatten(tabs.props.style as never) as { position?: string; flex?: number } | undefined;
    expect(tabsStyle?.position).not.toBe("absolute");
    expect(tabsStyle?.flex).toBe(1);
    // Отступ сверху даёт карточка: экран другой вкладки начинается сразу под ней, без второй безопасной зоны.
    await layoutCard();
    await act(async () => router.navigate("/payments"));
    expect(paddingAbove("route-payments")).toBe(0);
  });

  it("управляющий элемент наверху прокрутки лежит ниже карточки и остаётся нажимаемым", async () => {
    mockPoll.failed = true;
    await mount();
    const card = pathTo("poll-failure-anchor")!;
    const control = pathTo("top-control")!;
    expect(precedes(card, control)).toBe(true);
    await fireEvent.press(screen.getByTestId("top-control"));
    expect(onTopControl).toHaveBeenCalledTimes(1);
  });

  it("карточка обновления приложения на виду: карточки сбоя нет, экран со своей безопасной зоной; убрали («Позже») - карточка сбоя снова в потоке", async () => {
    mockPoll.failed = true;
    await mount();
    await act(async () => router.navigate("/payments"));
    expect(screen.queryByTestId("poll-failure")).not.toBeNull();
    await act(async () => reportUpdatePromptVisible(true));
    expect(screen.queryByTestId("poll-failure")).toBeNull();
    expect(paddingAbove("route-payments")).toBe(47);
    await act(async () => reportUpdatePromptVisible(false));
    await layoutCard();
    expect(precedes(pathTo("poll-failure-anchor")!, pathTo("route-payments")!)).toBe(true);
    expect(paddingAbove("route-payments")).toBe(0);
  });

  it("опрос в порядке: карточки нет; безопасная зона у каждого экрана своя, у «Главной» её нет (фото под строкой состояния)", async () => {
    await mount();
    expect(screen.queryByTestId("poll-failure-anchor")).toBeNull();
    expect(paddingAbove("top-control")).toBe(0);
    await act(async () => router.navigate("/payments"));
    expect(paddingAbove("route-payments")).toBe(47);
    // Полосы над вкладками, которая меняла высоту при смене вкладки (экраны дёргались на высоту строки состояния), больше нет.
    expect(screen.queryByTestId("safe-top")).toBeNull();
  });
});
