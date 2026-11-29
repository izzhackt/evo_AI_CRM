// Шапка пути на «Главной»: слои шапки (красные пятна, фото, содержимое) лежат в постоянных обёртках, а фото, отсчёт и «©»,
// которые приходят после первой отрисовки, входят и уходят внутри них. Прежде фото и «©» вставлялись прямо в список видов шапки между
// уже смонтированными, и Fabric на iPhone клал их в нативном дереве на чужое место (индекс вставки был меньше ожидаемого на число
// красных пятен и содержимого перед ним): фото оказывалось под красными пятнами, а отладочная сборка React Native обрывала
// приложение на «Attempt to unmount a view which has a different index» при уходе фото, которое не загрузилось.
// Нативного дерева в Jest нет, поэтому тест держит свойство, от которого зависит исправление: состав и порядок прямых видов
// шапки не зависят от того, есть ли фото, и фото и «©» никогда не стоят среди них.
import { fireEvent, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { selectCountryTimeline } from "@web/lib/portal/country-timeline";

import { JourneySection } from "@/features/admission/JourneySection";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));

const view = selectCountryTimeline("MY", { locale: "ru", today: "2026-11-25" })!;
const api = () => testApi(fakeTransport({}).transport);
const plain = { urls: { sized: "https://example.test/sized.jpg", original: "https://example.test/original.jpg" }, credit: { kind: "official" as const, sourceUrl: "https://example.test/source" } };
const LAYERS = ["hero-wash-layer", "hero-photo-layer", "hero-content"];

type Json = { props?: { testID?: string }; children?: (Json | string)[] | null };

/** Дерево, как его видит нативный слой: найти вид по testID и вернуть testID его прямых видов. */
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

const mount = (photo?: typeof plain) =>
  renderPortal(<JourneySection view={view} progress={null} source="saved" readFailed={false} assisted={false} photo={photo} hero={() => null} />, api());

describe("слои шапки: состав и порядок не зависят от фото", () => {
  it("без фото: пятна, пустой слой фото, содержимое", async () => {
    await mount();
    expect(directChildren("home-hero")).toEqual(LAYERS);
    expect(directChildren("hero-photo-layer")).toEqual([]);
  });

  it("с фото: те же три вида в том же порядке, фото и подложка лежат внутри слоя фото, «©» внутри содержимого", async () => {
    await mount(plain);
    expect(directChildren("home-hero")).toEqual(LAYERS);
    expect(directChildren("hero-photo-layer")).toEqual(["hero-photo", undefined]);
    expect(within(screen.getByTestId("hero-photo-layer")).getByTestId("hero-photo", { includeHiddenElements: true })).toBeTruthy();
    expect(within(screen.getByTestId("hero-content")).getByTestId("hero-credit")).toBeTruthy();
    expect(within(screen.getByTestId("hero-wash-layer")).getByTestId("hero-wash", { includeHiddenElements: true })).toBeTruthy();
  });

  it("фото не загрузилось (копия, затем оригинал): список видов шапки тот же, слой фото опустел, «©» ушла", async () => {
    await mount(plain);
    await fireEvent(screen.getByTestId("hero-photo", { includeHiddenElements: true }), "error", { nativeEvent: { error: "x" } });
    expect(directChildren("home-hero")).toEqual(LAYERS);
    await fireEvent(screen.getByTestId("hero-photo", { includeHiddenElements: true }), "error", { nativeEvent: { error: "x" } });
    expect(directChildren("home-hero")).toEqual(LAYERS);
    expect(directChildren("hero-photo-layer")).toEqual([]);
    expect(screen.queryByTestId("hero-credit")).toBeNull();
  });

  it("слой фото и красные пятна не перехватывают нажатия: кнопки шапки остаются нажимаемыми", async () => {
    await mount(plain);
    expect(screen.getByTestId("hero-photo-layer").props.pointerEvents).toBe("none");
    expect(screen.getByTestId("hero-wash-layer").props.pointerEvents).toBe("none");
    // кнопки лежат в содержимом, которое стоит над обоими слоями
    expect(within(screen.getByTestId("hero-content")).getByTestId("change-country")).toBeTruthy();
    expect(within(screen.getByTestId("hero-content")).getByTestId("journey-fold")).toBeTruthy();
    // содержимое - настоящий вид (`collapsable={false}`): его дети лежат внутри него, а не поднимаются в шапку к пятнам и фото
    expect(screen.getByTestId("hero-content").props.collapsable).toBe(false);
    // оба слоя растянуты на всю шапку (absoluteFill), иначе пятна и фото перестали бы её закрывать
    for (const id of ["hero-wash-layer", "hero-photo-layer"]) {
      expect(StyleSheet.flatten(screen.getByTestId(id).props.style)).toMatchObject({ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 });
    }
  });
});
