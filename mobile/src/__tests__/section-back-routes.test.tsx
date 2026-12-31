// «Назад» и вкладка у разделов «Ещё» и «Учёбы» на НАСТОЯЩЕМ expo-router: настоящая оболочка `(app)/_layout`, настоящая панель (`TabBar`),
// настоящие раскладки разделов, настоящие `go()`, `useOpenSection`, `useSectionBack`; экраны разделов - пустышки с настоящей строкой
// «‹ …» (`SectionBackRow`). Android опрашивает подписчиков «Назад» с последнего и берёт первого, кто ответил `true`: тест играет это
// порядком подписок (как в проверке код-ревью #1633). Что закрепляют проверки:
//  - «Назад» Android с экрана-входа раздела ведёт в оглавление, откуда раздел открыли, а с раздела, открытого с «Главной», - на «Главную»;
//    строка «‹ …» ведёт туда же и подписана этим местом; вкладка с «Главной» остаётся «Главной» (UX P1-3, код P1-2/P1-3);
//  - обработчик панели подписан один раз и не обгоняет обработчики экранов (защита выхода из теста, Эви из «Чатов»), что бы ни
//    перерисовало оболочку: карточка сбоя опроса, смена вкладки (код P1-2);
//  - `useOpenSection` сводит стек раздела к корню, прежде чем в него войти (проверка склейки, не только чистых функций);
//  - строка «‹ …» стоит у экрана-входа и не пропадает с корня, когда поверх него открыт урок, страна или карточка вуза (повторное
//    код-ревью 01.12, P2-1): под открытым экраном корень остаётся смонтированным, и потеря строки сдвигала его содержимое на 44 pt;
//  - доступ по уровню: approved по ссылке на «Документы», «Оплату» и беседу попадает на «Главную» (`Tabs.Protected`).
import { router, useNavigation } from "expo-router";
import { act, fireEvent, renderRouter, screen } from "expo-router/testing-library";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { BackHandler, Pressable, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import AppLayout from "@/app/(app)/_layout";
import * as CscaLayoutModule from "@/app/(app)/csca/_layout";
import * as EnglishLayoutModule from "@/app/(app)/english/_layout";
import * as MessagesLayoutModule from "@/app/(app)/messages/_layout";
import * as ProfessionsLayoutModule from "@/app/(app)/professions/_layout";
import EviRoute from "@/app/(app)/professions/evi";
import * as TestsLayoutModule from "@/app/(app)/tests/_layout";
import * as UniversitiesLayoutModule from "@/app/(app)/universities/_layout";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { openNextStep, useStepParam } from "@/features/learning/csca/routes";
import { StudyScreen } from "@/features/hub/StudyScreen";
import { go } from "@/features/portal/navigation";
import { LangProvider } from "@/i18n/LangProvider";
import { useFocusEffect } from "@/lib/focus";
import type { RpcTransport } from "@/lib/rpc";
import { reportTopNoticeHeight } from "@/shell/top-chrome";
import { holdSection } from "@/shell/held-sections";
import { switchToSection, useOpenSection } from "@/shell/open-section";
import { ThemeProvider } from "@/theme/ThemeProvider";

jest.mock("@/lib/focus", () => jest.requireActual("@/lib/focus"));
// Настоящий хук места экрана в навигации (в остальных тестах его заменяет jest.setup.ts).
jest.mock("@/shell/useSectionEntry", () => jest.requireActual("@/shell/useSectionEntry"));
const mockSession: { state: unknown; signOut: jest.Mock } = { state: null, signOut: jest.fn() };
const mockUnavailable: RpcTransport = async () => ({ data: null, error: { code: "42883" }, status: 404 });
jest.mock("@/session/SessionProvider", () => ({ useSession: () => mockSession }));
jest.mock("@/config", () => ({ getConfig: () => ({ portalBaseUrl: "https://portal.example.test" }) }));
jest.mock("@/lib/supabase", () => ({ getSupabase: () => ({}), platformTransport: () => (...args: Parameters<RpcTransport>) => mockUnavailable(...args) }));
jest.mock("@/api/PortalPoll", () => ({
  PortalPoll: ({ children }: { children: unknown }) => children,
  usePortalUnread: () => 0,
  usePokePoll: () => () => undefined,
  usePortalPollFailure: () => ({ failed: false, retry: () => undefined }),
}));
jest.mock("@/features/universities/IndexWarmup", () => ({ UniversityIndexWarmup: () => null }));
jest.mock("@/features/learning/csca/useCscaAccess", () => ({ useCscaAccess: () => ({ pending: false, available: true }) }));
// Сам экран Эви тяжёлый: вместо него метка; маршрут Эви с его обработчиком «Назад» настоящий.
jest.mock("@/features/learning/evi/EviScreen", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Text } = jest.requireActual<typeof import("react-native")>("react-native");
  return { EviScreen: () => React.createElement(Text, { testID: "route-evi" }, "evi") };
});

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
const signedIn = (tier: "assisted" | "approved") => ({
  kind: "active",
  session: {
    authority: { authUserId: "student-a", profileId: "p", membershipId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", organizationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", displayName: "Тест Студентов", platformRole: "student", platformAccessVersion: 1 },
    portalCase: { id: "33333333-3333-4333-8333-333333333333", studentDisplayName: "Тест Студентов", targetCountry: null, caseState: "active", portalActivatedAt: "2026-11-01T00:00:00Z" },
    tier,
  },
});

// ---- «Назад» Android: подписчики опрашиваются с последнего, первый ответивший `true` забирает нажатие ------------------------------
type Sub = { label: string; fn: () => boolean };
let subs: Sub[] = [];
let tabBarSubscriptions = 0;
const guardLog: string[] = [];
let nextLabel: string | null = null;
function labelFromStack(): string {
  if (nextLabel) {
    const label = nextLabel;
    nextLabel = null;
    return label;
  }
  const stack = new Error().stack ?? "";
  if (stack.includes("shell/TabBar")) return "TabBar";
  if (stack.includes("professions/evi")) return "Evi";
  return "container";
}
let backHandlerSpy: jest.SpyInstance | null = null;
function installBackHandler() {
  subs = [];
  tabBarSubscriptions = 0;
  backHandlerSpy?.mockRestore();
  backHandlerSpy = jest.spyOn(BackHandler, "addEventListener").mockImplementation(((_event: string, handler: () => boolean) => {
    const sub = { label: labelFromStack(), fn: handler };
    if (sub.label === "TabBar") tabBarSubscriptions += 1;
    subs.push(sub);
    return { remove: () => void subs.splice(subs.indexOf(sub), 1) };
  }) as never);
}
/** Одно нажатие «Назад» Android: кто его забрал (или `"EXIT"`, если никто). */
async function pressBack(): Promise<string> {
  let consumedBy = "EXIT";
  await act(async () => {
    for (let at = subs.length - 1; at >= 0; at -= 1) {
      if (subs[at]!.fn()) {
        consumedBy = subs[at]!.label;
        break;
      }
    }
  });
  return consumedBy;
}

// ---- Экраны ---------------------------------------------------------------------------------------------------------------------
const marker = (name: string) =>
  function Marker() {
    return <Text testID={`route-${name}`}>{name}</Text>;
  };
/** Корень раздела: пустышка с настоящей строкой «‹ …». */
const section = (name: string) =>
  function SectionRoot() {
    return (
      <>
        <SectionBackRow section={name} />
        <Text testID={`route-${name}`}>{name}</Text>
      </>
    );
  };
/**
 * Экран глубже корня раздела (урок, страна, карточка вуза) с настоящей строкой «‹ …»: у настоящих экранов строки на нём нет (у них своя
 * стрелка или её роль у стрелки пути), и тест видит, если она там вдруг окажется.
 */
const deeper = (name: string, section: string) =>
  function DeeperScreen() {
    return (
      <>
        <SectionBackRow section={section} testID={`${name}-back`} />
        <Text testID={`route-${name}`}>{name}</Text>
      </>
    );
  };
/** Корень CSCA: как пустышка раздела, но с настоящим открытием шага из параметра `step`. */
function CscaRoot() {
  useStepParam();
  return (
    <>
      <SectionBackRow section="csca" />
      <Text testID="route-csca">csca</Text>
    </>
  );
}
/** Тест с неотправленными ответами: удерживает раздел так же, как `TestScreen`; отпускает тест сам проверяющий. */
let releaseHeldTest: () => void = () => undefined;
function HeldTest() {
  const navigation = useNavigation();
  useEffect(() => {
    releaseHeldTest = holdSection("csca", () => switchToSection(navigation, "csca"));
    return () => releaseHeldTest();
  }, [navigation]);
  return <Text testID="route-csca-test">test</Text>;
}
/** Оглавление «Учёба»: кнопки входа в «Английский» и «Университеты» (с 02.12.2026 вузы здесь, а не в «Ещё») с начала (`useOpenSection`). */
function StudyHub() {
  const open = useOpenSection();
  return (
    <>
      <Pressable testID="open-english" onPress={() => open("english", "/english")}>
        <Text>english</Text>
      </Pressable>
      <Pressable testID="open-universities" onPress={() => open("universities", "/universities")}>
        <Text>universities</Text>
      </Pressable>
      <Pressable testID="open-csca" onPress={() => open("csca", "/csca")}>
        <Text>csca</Text>
      </Pressable>
    </>
  );
}
function MoreHub() {
  return (
    <Pressable testID="open-payments" onPress={() => router.navigate("/payments")}>
      <Text>payments</Text>
    </Pressable>
  );
}
/** Экран с защитой выхода, как у раннера теста (`useLeaveGuard`): подписывается по фокусу, сохраняет ответы и сам уходит в «Учёбу». */
function RunnerWithLeaveGuard() {
  const navigation = useNavigation();
  const exit = useRef(() => undefined as void);
  useEffect(() => {
    exit.current = () => {
      guardLog.push("save answers");
      router.navigate("/study");
    };
  });
  useFocusEffect(
    useCallback(() => {
      nextLabel = "runner";
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if ((navigation.getState?.()?.routes.length ?? 2) > 1) return false;
        exit.current();
        return true;
      });
      return () => sub.remove();
    }, [navigation]),
  );
  return <Text testID="route-runner">runner</Text>;
}

function files() {
  return {
    "(app)/_layout": AppLayout,
    "(app)/home": marker("home"),
    "(app)/documents": marker("documents"),
    "(app)/payments": section("payments"),
    "(app)/profile": section("profile"),
    "(app)/study": StudyHub,
    "(app)/more": MoreHub,
    "(app)/application": section("application"),
    "(app)/messages/_layout": MessagesLayoutModule as never,
    "(app)/messages/index": marker("messages-index"),
    "(app)/messages/chat": marker("chat"),
    "(app)/messages/updates": marker("updates"),
    "(app)/professions/_layout": ProfessionsLayoutModule as never,
    "(app)/professions/index": section("professions"),
    "(app)/professions/evi": EviRoute,
    "(app)/tests/_layout": TestsLayoutModule as never,
    "(app)/tests/index": section("tests"),
    "(app)/tests/[key]": RunnerWithLeaveGuard,
    "(app)/english/_layout": EnglishLayoutModule as never,
    "(app)/english/index": section("english"),
    "(app)/english/lesson/[lessonId]": deeper("lesson", "english"),
    "(app)/csca/_layout": CscaLayoutModule as never,
    "(app)/csca/index": CscaRoot,
    "(app)/csca/lesson/[lessonId]": deeper("csca-lesson", "csca"),
    "(app)/csca/test/[formId]": HeldTest,
    "(app)/universities/_layout": UniversitiesLayoutModule as never,
    "(app)/universities/index": section("universities"),
    "(app)/universities/[id]": deeper("university", "universities"),
    "(app)/universities/country/[code]/index": deeper("country", "universities"),
  };
}
async function mount(url: string, tier: "assisted" | "approved" = "assisted") {
  mockSession.state = signedIn(tier);
  installBackHandler();
  return renderRouter(files() as never, { initialUrl: url, wrapper: Wrapper });
}
const open = (url: string) => act(async () => router.navigate(url as never));
const goFromScreen = (url: string) => act(async () => go(url));
const selectedTab = () => ["home", "documents", "messages", "study", "more"].filter((id) => screen.queryByTestId(`tab-${id}`)?.props.accessibilityState?.selected);

type NavState = { type?: string; routes: { name: string; params?: Record<string, unknown>; state?: NavState }[] };
/** Стек раздела (имена экранов) из состояния навигации: ищется вкладка с таким именем в любом навигаторе. */
function stackOf(state: NavState | undefined, name: string): string[] | null {
  for (const route of state?.routes ?? []) {
    if (route.name === name && route.state) return route.state.routes.map((entry) => entry.name);
    const found = route.state ? stackOf(route.state, name) : null;
    if (found) return found;
  }
  return null;
}

beforeEach(() => {
  guardLog.length = 0;
  nextLabel = null;
});
afterEach(() => {
  backHandlerSpy?.mockRestore();
  backHandlerSpy = null;
  // Экраны уже размонтированы (очистка RNTL идёт раньше): обычный вызов, без `act`; `act` вне теста ломает следующий `renderRouter`.
  reportTopNoticeHeight(0);
});

describe("раздел, открытый с «Главной»: «Главная» остаётся горящей, «Назад» и строка ведут на неё", () => {
  it("«Открыть оплату»: путь /payments?from=home, горит «Главная», строка «‹ Главная», «Назад» Android - на «Главную»", async () => {
    const view = await mount("/home");
    await goFromScreen("/payments");
    expect(view.getPathname()).toBe("/payments");
    expect(view.getSearchParams()).toMatchObject({ from: "home" });
    expect(selectedTab()).toEqual(["home"]);
    const back = screen.getByTestId("payments-back");
    expect(back).toHaveAccessibleName("Назад: Главная");
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/home");
  });

  it("строка «‹ Главная» ведёт на «Главную» (то же место, что «Назад» Android)", async () => {
    const view = await mount("/home");
    await goFromScreen("/payments");
    await fireEvent.press(screen.getByTestId("payments-back"));
    expect(view.getPathname()).toBe("/home");
  });

  it("вуз из избранного: «Главная» горит и на карточке, и глубже по каталогу; «Назад» с карточки - на «Главную», глубже - на шаг назад", async () => {
    const view = await mount("/home");
    await goFromScreen("/universities/00000000-0000-4000-8000-000000000001");
    expect(view.getPathname()).toBe("/universities/00000000-0000-4000-8000-000000000001");
    expect(selectedTab()).toEqual(["home"]);
    await open("/universities/country/cn");
    expect(view.getPathname()).toBe("/universities/country/cn");
    expect(selectedTab()).toEqual(["home"]);
    // глубже входа «Назад» возвращает навигатор: на карточку
    expect(await pressBack()).toBe("container");
    expect(view.getPathname()).toBe("/universities/00000000-0000-4000-8000-000000000001");
    // с карточки - на «Главную»
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/home");
  });

  it("анкета («Открыть анкету» у approved): строка «‹ Главная», «Назад» - на «Главную»", async () => {
    const view = await mount("/home", "approved");
    await goFromScreen("/application");
    expect(selectedTab()).toEqual(["home"]);
    expect(screen.getByTestId("application-back")).toHaveAccessibleName("Назад: Главная");
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/home");
  });

  it("«Продолжить» с «Главной» открывает урок CSCA: под ним главная CSCA, горит «Главная», «Назад» - к ней и на «Главную»", async () => {
    const view = await mount("/home");
    const lessonId = "11111111-1111-4111-8111-111111111111";
    // Дважды: второй раз стек CSCA уже открыт, и тот же шаг должен открыться снова.
    for (const attempt of [1, 2]) {
      await act(async () => openNextStep({ kind: "lesson", lessonId }));
      expect([attempt, view.getPathname()]).toEqual([attempt, `/csca/lesson/${lessonId}`]);
      expect(stackOf(view.getRouterState() as never, "csca")).toEqual(["index", "lesson/[lessonId]"]);
      expect(selectedTab()).toEqual(["home"]);
      expect(await pressBack()).toBe("container");
      expect(view.getPathname()).toBe("/csca");
      expect(selectedTab()).toEqual(["home"]);
      expect(screen.getByTestId("csca-back")).toHaveAccessibleName("Назад: Главная");
      expect(await pressBack()).toBe("TabBar");
      expect(view.getPathname()).toBe("/home");
    }
  });

  it("переход не с «Главной» метки не получает: из «Чатов» и из других разделов оплата - раздел «Ещё»", async () => {
    const view = await mount("/messages");
    await goFromScreen("/payments");
    expect(view.getSearchParams()).not.toMatchObject({ from: "home" });
    expect(selectedTab()).toEqual(["more"]);
  });
});

describe("раздел, открытый из оглавления: «Ещё» и «Учёба» горят, «Назад» и строка ведут в оглавление", () => {
  it("«Ещё» -> «Оплата»: горит «Ещё», строка «‹ Ещё», «Назад» Android - в «Ещё»", async () => {
    const view = await mount("/more");
    await fireEvent.press(screen.getByTestId("open-payments"));
    expect(view.getPathname()).toBe("/payments");
    expect(selectedTab()).toEqual(["more"]);
    expect(screen.getByTestId("payments-back")).toHaveAccessibleName("Назад: Ещё");
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/more");
  });

  it("«Учёба» -> «Университеты» (корень каталога, с 02.12.2026): горит «Учёба», «‹ Учёба» и «Назад» ведут в «Учёбу»", async () => {
    const view = await mount("/study");
    await fireEvent.press(screen.getByTestId("open-universities"));
    expect(view.getPathname()).toBe("/universities");
    expect(selectedTab()).toEqual(["study"]);
    expect(screen.getByTestId("universities-back")).toHaveAccessibleName("Назад: Учёба");
    await fireEvent.press(screen.getByTestId("universities-back"));
    expect(view.getPathname()).toBe("/study");
    await fireEvent.press(screen.getByTestId("open-universities"));
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/study");
  });

  it("«Учёба» -> «Английский»: горит «Учёба», строка «‹ Учёба»", async () => {
    const view = await mount("/study");
    await fireEvent.press(screen.getByTestId("open-english"));
    expect(view.getPathname()).toBe("/english");
    expect(selectedTab()).toEqual(["study"]);
    expect(screen.getByTestId("english-back")).toHaveAccessibleName("Назад: Учёба");
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/study");
  });

  it("оплата, открытая с «Главной», а потом из «Ещё»: метка прежнего захода не остаётся, горит «Ещё», строка «‹ Ещё»", async () => {
    const view = await mount("/home");
    await goFromScreen("/payments");
    expect(selectedTab()).toEqual(["home"]);
    await open("/more");
    await fireEvent.press(screen.getByTestId("open-payments"));
    expect(view.getPathname()).toBe("/payments");
    expect(selectedTab()).toEqual(["more"]);
    expect(screen.getByTestId("payments-back")).toHaveAccessibleName("Назад: Ещё");
  });

  it("вуз с «Главной», потом каталог из «Учёбы»: вход сводит стек к корню, метка не остаётся, горит «Учёба»", async () => {
    const view = await mount("/home");
    await goFromScreen("/universities/00000000-0000-4000-8000-000000000001");
    expect(selectedTab()).toEqual(["home"]);
    await open("/study");
    await fireEvent.press(screen.getByTestId("open-universities"));
    expect(view.getPathname()).toBe("/universities");
    expect(selectedTab()).toEqual(["study"]);
    expect(screen.getByTestId("universities-back")).toHaveAccessibleName("Назад: Учёба");
  });
});

describe("обработчик «Назад» панели: подписан один раз и не обгоняет экранные", () => {
  it("защита выхода из теста срабатывает раньше панели и после появления карточки сбоя опроса (панель не подписывается заново)", async () => {
    const view = await mount("/study");
    await goFromScreen("/tests/orvis92?from=study");
    expect(view.getPathname()).toBe("/tests/orvis92");
    expect(subs.at(-1)?.label).toBe("runner");
    // карточка сбоя опроса встала: оболочка перерисована, `navigateToTab` у панели новая - прежний код подписывался заново последним
    await act(async () => reportTopNoticeHeight(40));
    expect(subs.at(-1)?.label).toBe("runner");
    expect(await pressBack()).toBe("runner");
    expect(guardLog).toEqual(["save answers"]);
    expect(view.getPathname()).toBe("/study");
  });

  it("Эви, открытая из «Чатов», после перерисовки оболочки по-прежнему возвращает в «Чаты», а не в «Ещё»", async () => {
    const view = await mount("/messages");
    await open("/professions/evi?from=chats");
    expect(view.getPathname()).toBe("/professions/evi");
    await act(async () => reportTopNoticeHeight(40));
    expect(await pressBack()).toBe("Evi");
    expect(view.getPathname()).toBe("/messages");
  });

  it("панель подписывается на «Назад» один раз за всё время: смена вкладок и состояния оболочки её подписку не повторяют", async () => {
    await mount("/home");
    expect(tabBarSubscriptions).toBe(1);
    await open("/more");
    await open("/payments");
    await act(async () => reportTopNoticeHeight(40));
    await open("/documents");
    await act(async () => reportTopNoticeHeight(0));
    await open("/study");
    expect(tabBarSubscriptions).toBe(1);
    expect(subs.filter((sub) => sub.label === "TabBar")).toHaveLength(1);
  });
});

describe("раздел из оглавления открывается с начала (`useOpenSection` сводит стек к корню)", () => {
  it("«Английский»: урок поверх списка, уход на «Главную» и вход из «Учёбы» - в стеке один список, «Назад» ведёт в «Учёбу», а не в забытый урок", async () => {
    const view = await mount("/study");
    await fireEvent.press(screen.getByTestId("open-english"));
    await open("/english/lesson/l1");
    expect(view.getPathname()).toBe("/english/lesson/l1");
    expect(stackOf(view.getRouterState() as never, "english")).toEqual(["index", "lesson/[lessonId]"]);
    await open("/home");
    await open("/study");
    await fireEvent.press(screen.getByTestId("open-english"));
    expect(view.getPathname()).toBe("/english");
    expect(stackOf(view.getRouterState() as never, "english")).toEqual(["index"]);
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/study");
  });

  it("тест с неотправленными ответами: карточка раздела и строка даты открывают его как есть; отпущенный раздел снова открывается с начала", async () => {
    const view = await mount("/study");
    await fireEvent.press(screen.getByTestId("open-csca"));
    await open("/csca/test/f1");
    const held = ["index", "test/[formId]"];
    expect(stackOf(view.getRouterState() as never, "csca")).toEqual(held);

    await open("/study");
    await fireEvent.press(screen.getByTestId("open-csca"));
    expect(view.getPathname()).toBe("/csca/test/f1");
    expect(stackOf(view.getRouterState() as never, "csca")).toEqual(held);

    // Строка «CSCA: экзамен» на «Главной» (`go`): второй главной раздела поверх теста не появляется.
    await open("/home");
    await goFromScreen("/csca?view=about");
    expect(view.getPathname()).toBe("/csca/test/f1");
    expect(stackOf(view.getRouterState() as never, "csca")).toEqual(held);

    await act(async () => releaseHeldTest());
    await open("/study");
    await fireEvent.press(screen.getByTestId("open-csca"));
    expect(view.getPathname()).toBe("/csca");
    expect(stackOf(view.getRouterState() as never, "csca")).toEqual(["index"]);
  });

  // Код-ревью #1636, мутация M12: заглушка `StudyHub` выше сама зовёт `useOpenSection`, и карточка «Университеты» настоящей «Учёбы»
  // могла бы перейти на `router.navigate` (вуз и страна, забытые в стеке раздела, встали бы под каталог) - ни один тест этого не видел.
  it("«Университеты»: настоящая карточка «Учёбы» (`study-universities`) входит с начала - забытые страна и вуз под каталог не встают", async () => {
    mockSession.state = signedIn("assisted");
    installBackHandler();
    const view = await renderRouter({ ...files(), "(app)/study": StudyScreen } as never, { initialUrl: "/study", wrapper: Wrapper });
    await fireEvent.press(await screen.findByTestId("study-universities"));
    expect(view.getPathname()).toBe("/universities");
    expect(selectedTab()).toEqual(["study"]);
    expect(screen.getByTestId("universities-back")).toHaveAccessibleName("Назад: Учёба");
    await open("/universities/country/cn");
    await open("/universities/00000000-0000-4000-8000-000000000001");
    expect(stackOf(view.getRouterState() as never, "universities")).toEqual(["index", "country/[code]/index", "[id]"]);
    await open("/home");
    await open("/study");
    await fireEvent.press(await screen.findByTestId("study-universities"));
    expect(view.getPathname()).toBe("/universities");
    expect(stackOf(view.getRouterState() as never, "universities")).toEqual(["index"]);
    expect(await pressBack()).toBe("TabBar");
    expect(view.getPathname()).toBe("/study");
  });
});

// Повторное код-ревью 01.12, P2-1. `state.index` стека - номер ОТКРЫТОГО экрана, а не этого: у корня, накрытого уроком, прежняя проверка
// `state.index === 0` давала «не вход». Строка исчезала в том же кадре, где урок ложился поверх (корень при этом ещё на экране, идёт
// переход), содержимое корня прыгало вверх на 44 pt и вниз при возврате. Верно сверять ключ СВОЕГО маршрута с первым в стеке.
describe("строка «‹ …» у входа в раздел: корень, накрытый более глубоким экраном, её не теряет, а сам глубокий экран её не получает", () => {
  const hidden = { includeHiddenElements: true } as const;
  const LESSON_STACK = ["index", "lesson/[lessonId]"];

  it("раздел из оглавления: урок поверх «Английского» - у корня строка «‹ Учёба» остаётся, а при возврате она одна и на месте", async () => {
    const view = await mount("/study");
    await fireEvent.press(screen.getByTestId("open-english"));
    expect(screen.getByTestId("english-back")).toHaveAccessibleName("Назад: Учёба");
    await open("/english/lesson/l1");
    expect(view.getPathname()).toBe("/english/lesson/l1");
    expect(stackOf(view.getRouterState() as never, "english")).toEqual(LESSON_STACK);
    // корень под уроком остаётся на экране, пока идёт переход: его раскладка не должна меняться
    expect(screen.getByTestId("english-back", hidden)).toHaveAccessibleName("Назад: Учёба");
    expect(await pressBack()).toBe("container");
    expect(view.getPathname()).toBe("/english");
    expect(screen.getAllByTestId("english-back", hidden)).toHaveLength(1);
    expect(screen.getByTestId("english-back")).toHaveAccessibleName("Назад: Учёба");
  });

  it("раздел, открытый с «Главной» (контроль: метка держала строку и раньше): под уроком у корня «‹ Главная»", async () => {
    const view = await mount("/home");
    await goFromScreen("/english");
    expect(screen.getByTestId("english-back")).toHaveAccessibleName("Назад: Главная");
    await open("/english/lesson/l1");
    expect(stackOf(view.getRouterState() as never, "english")).toEqual(LESSON_STACK);
    expect(screen.getByTestId("english-back", hidden)).toHaveAccessibleName("Назад: Главная");
  });

  it("глубже корня строки нет: ни у урока, ни у страны, ни у карточки вуза, и когда их накрывает ещё один экран", async () => {
    const view = await mount("/study");
    await fireEvent.press(screen.getByTestId("open-english"));
    await open("/english/lesson/l1");
    expect(screen.getByTestId("route-lesson")).toBeTruthy();
    expect(screen.queryByTestId("lesson-back", hidden)).toBeNull();

    await open("/study");
    await fireEvent.press(screen.getByTestId("open-universities"));
    await open("/universities/country/cn");
    await open("/universities/00000000-0000-4000-8000-000000000001");
    expect(stackOf(view.getRouterState() as never, "universities")).toEqual(["index", "country/[code]/index", "[id]"]);
    // экраны на месте (без них проверка пуста), строки у них нет, и у страны, накрытой карточкой, тоже
    expect(screen.getByTestId("route-university")).toBeTruthy();
    expect(screen.getByTestId("route-country", hidden)).toBeTruthy();
    expect(screen.queryByTestId("university-back", hidden)).toBeNull();
    expect(screen.queryByTestId("country-back", hidden)).toBeNull();
  });

  it("заход с «Главной» поверх забытого стека раздела: верхний экран - вход, у него «‹ Главная»; корень в основании остаётся «‹ Учёба»", async () => {
    const view = await mount("/study");
    await fireEvent.press(screen.getByTestId("open-english"));
    await open("/english/lesson/l1");
    await open("/home");
    await goFromScreen("/english");
    // `navigate` не возвращается к корню забытого стека, а кладёт второй список поверх урока (`shell/open-section.ts`)
    expect(stackOf(view.getRouterState() as never, "english")).toEqual([...LESSON_STACK, "index"]);
    expect(view.getSearchParams()).toMatchObject({ from: "home" });
    expect(selectedTab()).toEqual(["home"]);
    // верхний экран не первый в стеке, но заход начат им с «Главной»: строка у него есть и ведёт на неё
    expect(screen.getByTestId("english-back")).toHaveAccessibleName("Назад: Главная");
    expect(screen.getAllByTestId("english-back", hidden).map((row) => row.props.accessibilityLabel)).toEqual(["Назад: Учёба", "Назад: Главная"]);
    await fireEvent.press(screen.getByTestId("english-back"));
    expect(view.getPathname()).toBe("/home");
  });
});

describe("доступ по уровню (`Tabs.Protected`): approved не попадает на разделы сопровождаемого", () => {
  it.each(["/documents", "/payments", "/messages/chat"])("approved по ссылке на %s попадает на «Главную»", async (url) => {
    const view = await mount("/home", "approved");
    await open(url);
    expect(view.getPathname()).toBe("/home");
  });

  it("assisted те же разделы открывает", async () => {
    const view = await mount("/home", "assisted");
    for (const url of ["/documents", "/payments", "/messages/chat"]) {
      await open(url);
      expect(view.getPathname()).toBe(url);
    }
  });
});

describe("«Чаты» после колокольчика (QA 30.11.2026, D7): вход с «Главной» не оставляет вкладку на ленте", () => {
  const leaveAndReturn = async () => {
    await fireEvent.press(screen.getByTestId("tab-study"));
    await fireEvent.press(screen.getByTestId("tab-messages"));
  };

  it("колокольчик ложит ленту поверх списка: после ухода с вкладки и возврата открыт список, в стеке один список", async () => {
    const view = await mount("/messages");
    await open("/home");
    await goFromScreen("/messages/updates");
    expect(view.getPathname()).toBe("/messages/updates");
    expect(view.getSearchParams()).toMatchObject({ from: "home" });
    expect(stackOf(view.getRouterState() as never, "messages")).toEqual(["index", "updates"]);
    await leaveAndReturn();
    expect(screen.queryByTestId("route-messages-index")).toBeTruthy();
    expect(screen.queryByTestId("route-updates")).toBeNull();
    expect(stackOf(view.getRouterState() as never, "messages")).toEqual(["index"]);
  });

  it("лента, открытая изнутри «Чатов» (не с «Главной»), по-прежнему запоминается: вкладка возвращается туда, где студент остановился", async () => {
    const view = await mount("/messages");
    await open("/messages/updates");
    expect(view.getSearchParams()).not.toMatchObject({ from: "home" });
    await leaveAndReturn();
    expect(screen.queryByTestId("route-updates")).toBeTruthy();
  });

  it("подпись на «Чатах» остаётся: метка с «Главной» вкладку не меняет, горят «Чаты»", async () => {
    await mount("/home");
    await goFromScreen("/messages/updates");
    expect(selectedTab()).toEqual(["messages"]);
  });
});
