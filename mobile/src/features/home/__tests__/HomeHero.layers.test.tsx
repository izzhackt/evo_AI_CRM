// Шапка «Главной» (`HomeHero`): слои лежат в постоянных обёртках, а фото и подложки, которые приходят после первой отрисовки,
// входят и уходят внутри них. Это то самое свойство, что держит `JourneySection.hero-layers.test.tsx` для шапки пути: прежде фото
// вставлялось прямо в список видов шапки между уже смонтированными, и Fabric на iPhone клал его в нативном дереве на чужое место;
// отладочная сборка React Native обрывала приложение на «Attempt to unmount a view which has a different index» (#1631). Шапку нового
// вида «Живой EVO» (30.11.2026) собрали заново, а теста её структуры не было; здесь он (код-ревью #1633).
// Нативного дерева в Jest нет, поэтому тест держит свойство, от которого зависит исправление: состав и порядок прямых видов шапки и
// её слоёв не зависят от того, есть ли фото, новые виды появляются только внутри своего слоя, а подложка под строкой состояния
// приходит вместе с фото внутри слоя фото, а не отдельным видом шапки. Кнопки «©» с подписью автора в шапке больше нет (решение
// владельца 07.12.2026): колонка текста - две постоянные обёртки, и с фото, и без него, и когда фото пришло позже первой отрисовки.
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { HomeHero, type HeroStep } from "@/features/home/HomeHero";
import { PortalShell, renderPortal, testApi, testClient } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));

const plain = { urls: { sized: "https://example.test/sized.jpg", original: "https://example.test/original.jpg" } };
const hidden = { includeHiddenElements: true };
const content = { displayName: "Айбек Садыков", studyCountry: "Китай", intake: "набор на сентябрь 2027 года", countdown: null, country: null };

type Json = { props?: { testID?: string }; children?: (Json | string)[] | null };

/** Дерево, как его видит нативный слой: найти вид по testID и вернуть testID его прямых видов (`undefined` - вид без testID, обёртка). */
function directChildren(testID: string): (string | undefined)[] {
  const find = (node: Json | string | null | undefined): Json | null => {
    if (!node || typeof node === "string") return null;
    if (node.props?.testID === testID) return node;
    for (const child of node.children ?? []) {
      const found = find(child);
      if (found) return found;
    }
    return null;
  };
  const root = find(screen.toJSON() as unknown as Json);
  return (root?.children ?? []).map((child) => (typeof child === "string" ? child : child.props?.testID));
}

const LAYERS = ["hero-photo-layer", "hero-content", "home-sheet-edge"];
const step: HeroStep = { kind: "all" };

const mount = (photo: typeof plain | null, withStep: HeroStep | null = step) =>
  renderPortal(
    <HomeHero content={content} bell={false} photo={photo} onPhotoFailed={() => undefined} step={withStep} stepsOpen={false} onStep={() => undefined} pathHeading="Путь поступления: Китай" />,
    testApi(fakeTransport({}).transport),
  );

describe("слои шапки «Главной»: состав и порядок не зависят от фото", () => {
  it("без фото: слой фото, содержимое, край листа; слой фото пуст", async () => {
    await mount(null);
    expect(directChildren("home-hero")).toEqual(LAYERS);
    expect(directChildren("hero-photo-layer")).toEqual([]);
    // колонка текста: обёртка содержимого и обёртка пилюли - оба вида стоят всегда, даже когда пилюли нет
    expect(directChildren("hero-text")).toEqual([undefined, undefined]);
  });

  it("с фото: те же три вида в том же порядке; фото, градиент и подложка под строкой состояния внутри слоя фото; в колонке текста те же две обёртки, подписи «©» нет", async () => {
    await mount(plain);
    expect(directChildren("home-hero")).toEqual(LAYERS);
    expect(directChildren("hero-photo-layer")).toEqual(["hero-photo", "hero-gradient", "hero-top-scrim"]);
    expect(within(screen.getByTestId("hero-photo-layer")).getByTestId("hero-top-scrim", hidden)).toBeTruthy();
    expect(directChildren("hero-text")).toEqual([undefined, undefined]);
    expect(screen.queryByTestId("hero-credit")).toBeNull();
    expect(screen.queryByText("©", hidden)).toBeNull();
  });

  it("пилюли шага нет (страна не выбрана): обёртка пилюли на месте и пуста, состав шапки прежний", async () => {
    await mount(plain, null);
    expect(directChildren("home-hero")).toEqual(LAYERS);
    expect(directChildren("hero-text")).toEqual([undefined, undefined]);
    expect(screen.queryByTestId("journey-all")).toBeNull();
  });

  it("фото пришло после первой отрисовки: список видов шапки и колонки текста тот же, фото легло внутрь своего слоя", async () => {
    const api = testApi(fakeTransport({}).transport);
    const client = testClient();
    const tree = (photo: typeof plain | null) => (
      <PortalShell api={api} client={client}>
        <HomeHero content={content} bell={false} photo={photo} onPhotoFailed={() => undefined} step={step} stepsOpen={false} onStep={() => undefined} pathHeading="Путь поступления: Китай" />
      </PortalShell>
    );
    const view = await render(tree(null));
    const before = { hero: directChildren("home-hero"), text: directChildren("hero-text"), photo: directChildren("hero-photo-layer") };
    expect(before).toEqual({ hero: LAYERS, text: [undefined, undefined], photo: [] });
    await view.rerender(tree(plain));
    // новые виды (фото, градиент, подложка) вошли только в слой фото; ничего не встало среди смонтированных соседей
    expect(directChildren("home-hero")).toEqual(before.hero);
    expect(directChildren("hero-text")).toEqual(before.text);
    expect(directChildren("hero-photo-layer")).toEqual(["hero-photo", "hero-gradient", "hero-top-scrim"]);
    await view.rerender(tree(null));
    expect(directChildren("home-hero")).toEqual(before.hero);
    expect(directChildren("hero-text")).toEqual(before.text);
    expect(directChildren("hero-photo-layer")).toEqual([]);
  });

  it("фото не загрузилось (копия, затем оригинал): список видов шапки тот же, слой фото опустел вместе с градиентом и подложкой", async () => {
    await mount(plain);
    await fireEvent(screen.getByTestId("hero-photo", hidden), "error", { nativeEvent: { error: "x" } });
    expect(directChildren("home-hero")).toEqual(LAYERS);
    expect(directChildren("hero-photo-layer")).toEqual(["hero-photo", "hero-gradient", "hero-top-scrim"]);
    await fireEvent(screen.getByTestId("hero-photo", hidden), "error", { nativeEvent: { error: "x" } });
    expect(directChildren("home-hero")).toEqual(LAYERS);
  });
});

describe("слои шапки: не мешают нажатиям и лежат на всю шапку", () => {
  it("слой фото и подложка под строкой состояния не перехватывают нажатия; кнопки лежат в содержимом, которое стоит над ними", async () => {
    await mount(plain);
    expect(screen.getByTestId("hero-photo-layer").props.pointerEvents).toBe("none");
    expect(screen.getByTestId("hero-top-scrim", hidden).props.pointerEvents).toBe("none");
    expect(within(screen.getByTestId("hero-content")).getByTestId("journey-all")).toBeTruthy();
    // содержимое - настоящий вид (`collapsable={false}`): его дети лежат внутри него, а не поднимаются в шапку к фото
    expect(screen.getByTestId("hero-content").props.collapsable).toBe(false);
    expect(StyleSheet.flatten(screen.getByTestId("hero-photo-layer").props.style)).toMatchObject({ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 });
  });

  it("подложка под строкой состояния прижата к верху шапки и не вытеснена из слоя фото (высота - безопасная зона и запас)", async () => {
    await mount(plain);
    const style = StyleSheet.flatten(screen.getByTestId("hero-top-scrim", hidden).props.style) as Record<string, unknown>;
    expect(style).toMatchObject({ position: "absolute", top: 0, left: 0, right: 0 });
    // у `Svg` высота лежит в параметрах вида: безопасная зона 47 (рамка теста) + запас 24
    expect(screen.getByTestId("hero-top-scrim", hidden).props.height ?? (screen.getByTestId("hero-top-scrim", hidden).props as { bbHeight?: unknown }).bbHeight).toEqual(47 + 24);
  });
});
