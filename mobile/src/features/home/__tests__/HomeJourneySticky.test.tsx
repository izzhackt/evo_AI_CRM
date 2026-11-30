// «Главная» на НАСТОЯЩЕМ ScrollView React Native (не на заглушке Jest). В новом виде (вариант B, 30.11.2026) строки «Шаг N из M»
// под шапкой нет: текущий шаг - белая пилюля в шапке, и экран ничего не закрепляет. Ревью #1577 остаётся в силе для пилюли:
// открыть и свернуть путь не пересоздают её (кнопка с фокусом читалки не пропадает). Ниже - настоящий `ScrollViewStickyHeader` с
// числами, снятыми на телефоне: правило запаса ROW_SLACK шапки пути (JourneySection), которым живёт закреплённая строка там.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ComponentType, ReactNode } from "react";
import { Animated, View } from "react-native";

import { PIN_MAX_SHARE, ROW_SLACK } from "@/features/admission/JourneySection";
import { HomeScreen } from "@/features/home/HomeScreen";
import { setReducedMotionForTests } from "@/ui/motion";
import { homeHandlers, restoreNow, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

jest.unmock("react-native/Libraries/Components/ScrollView/ScrollView");
jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());

const layout = (height: number, y = 0) => ({ nativeEvent: { layout: { x: 0, y, width: 358, height } } });
type Config = { inputRange: number[]; outputRange: number[] };

beforeEach(async () => {
  jest.requireMock("expo-file-system").__files.clear();
  await AsyncStorage.clear();
  setNow("2026-09-08T05:00:00Z");
});
afterEach(() => {
  restoreNow();
  jest.restoreAllMocks();
  setReducedMotionForTests(true);
});

async function openHome() {
  const { transport } = fakeTransport(homeHandlers("MY"));
  await renderPortal(<HomeScreen />, testApi(transport));
  return screen.findByTestId("journey-now");
}

describe("новый вид: экран ничего не закрепляет, пилюля шага не пересоздаётся", () => {
  it("у настоящего ScrollView нет закреплённых блоков ни при свёрнутом, ни при раскрытом пути", async () => {
    await openHome();
    expect(screen.getByTestId("screen-scroll").props.stickyHeaderIndices).toBeUndefined();
    await fireEvent.press(screen.getByTestId("journey-now"));
    await screen.findByTestId("journey-body");
    expect(screen.getByTestId("screen-scroll").props.stickyHeaderIndices).toBeUndefined();
  });

  it("открыть и свернуть путь три раза: пилюля и шапка остаются теми же узлами (читалка не теряет фокус)", async () => {
    const pill = await openHome();
    const hero = screen.getByTestId("home-hero");
    for (let turn = 0; turn < 3; turn += 1) {
      await fireEvent.press(screen.getByTestId("journey-now"));
      await screen.findByTestId("journey-body");
      await fireEvent.press(screen.getByTestId("journey-fold"));
      await waitFor(() => expect(screen.queryByTestId("journey-body")).toBeNull());
      expect(screen.getByTestId("journey-now")).toBe(pill);
      expect(screen.getByTestId("home-hero")).toBe(hero);
    }
  });
});

// ---- Настоящий ScrollViewStickyHeader ------------------------------------------------------------------------------------------
type StickyHeaderProps = { scrollAnimatedValue: Animated.Value; nextHeaderLayoutY: number | null; onLayout: () => void; inverted: boolean; scrollViewHeight: number | null; children?: ReactNode };
const StickyHeader = (jest.requireActual("react-native/Libraries/Components/ScrollView/ScrollViewStickyHeader") as { default: ComponentType<StickyHeaderProps> }).default;

/**
 * Что настоящий `ScrollViewStickyHeader` делает со строкой при таких числах раскладки: «отпущена» - после точки столкновения с
 * блоком за ней перемещение перестаёт расти (последние два значения равны), `travel` - на сколько пунктов она успевает
 * закрепиться; «держится навсегда» - перемещение растёт вместе с прокруткой (последнее значение 1 на единицу входа).
 */
async function rowBehaviour(row: { y: number; height: number }, nextHeaderLayoutY: number) {
  const scrollY = new Animated.Value(0);
  const interpolate = jest.spyOn(scrollY, "interpolate");
  const view = await render(
    <StickyHeader scrollAnimatedValue={scrollY} nextHeaderLayoutY={nextHeaderLayoutY} onLayout={() => undefined} inverted={false} scrollViewHeight={null}>
      <View testID="sticky-child" />
    </StickyHeader>,
  );
  await fireEvent(screen.getByTestId("sticky-child").parent!, "layout", layout(row.height, row.y));
  const { outputRange } = interpolate.mock.calls.at(-1)![0] as Config;
  const released = outputRange.length >= 2 && outputRange.at(-1) === outputRange.at(-2);
  await view.unmount();
  return { released, travel: released ? outputRange.at(-1)! : Number.POSITIVE_INFINITY };
}

describe("настоящий ScrollViewStickyHeader отпускает строку при числах с телефона", () => {
  // Android-эмулятор, свёрнутый путь: строка и нулевой блок за ней, числа раскладки как есть
  const ROW = { y: 356.190491, height: 117.333336 };
  const END_Y = 473.523804;

  it("без запаса левая часть меньше правой на 2e-5: строка держится навсегда (дефект, из-за которого она закрывала карточки)", async () => {
    expect(END_Y - ROW.height).toBeLessThan(ROW.y);
    expect(ROW.y - (END_Y - ROW.height)).toBeLessThan(1e-4);
    expect((await rowBehaviour(ROW, END_Y)).released).toBe(false);
  });

  it("с запасом ROW_SLACK под строкой её отпускают, и закрепляется она не больше чем на этот запас", async () => {
    const behaviour = await rowBehaviour(ROW, END_Y + ROW_SLACK);
    expect(behaviour.released).toBe(true);
    expect(behaviour.travel).toBeCloseTo(ROW_SLACK, 3);
  });

  it("раскрытый путь: шаги между строкой и нулевым блоком отпускают строку и без запаса, ход равен их высоте", async () => {
    const behaviour = await rowBehaviour(ROW, END_Y + 700);
    expect(behaviour.released).toBe(true);
    expect(behaviour.travel).toBeGreaterThanOrEqual(700 - 1e-3);
  });

  it("триста раскладок с округлением float32: с запасом отпущены все, без запаса часть держится навсегда", async () => {
    let seed = 12345;
    const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296; // детерминированный генератор
    let stuckWithout = 0;
    for (let trial = 0; trial < 300; trial += 1) {
      const row = { y: Math.fround(100 + random() * 2000), height: Math.fround(40 + random() * 340) };
      const end = Math.fround(row.y + row.height); // как складывает раскладка: числа float32
      if (!(await rowBehaviour(row, end)).released) stuckWithout += 1;
      expect((await rowBehaviour(row, Math.fround(end + ROW_SLACK))).released).toBe(true);
    }
    expect(stuckWithout).toBeGreaterThan(0); // класс дефекта настоящий: на части раскладок равенство ломается в худшую сторону
  });

  it("без запаса ровно у нижнего края строка не отпускается (порча: запас убран)", async () => {
    // страховка самого теста: при нулевом запасе настоящая раскладка телефона даёт «держится навсегда»
    expect(PIN_MAX_SHARE).toBe(0.4);
    expect((await rowBehaviour(ROW, END_Y)).released).toBe(false);
  });
});
