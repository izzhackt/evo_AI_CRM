// Блок пути на «Главной» (веб #1489, #1512): строка текущего шага, завершённое дело, свёрнутость по умолчанию, шапка с
// фото и без, путь Китая по руководству куратора из общего файла контента.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { COUNTRY_TIMELINES, selectCountryTimeline, timelineStepProgress } from "@web/lib/portal/country-timeline";

import { JourneySection } from "@/features/admission/JourneySection";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";
import { lightTokens } from "@/theme/tokens.generated";

jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));

// Раскрытые шаги и свёрнутость пути помнит приложение: между тестами память чистится.
beforeEach(async () => {
  await AsyncStorage.clear();
});

const view = (country: string, locale: "ru" | "ky" = "ru") => selectCountryTimeline(country, { locale, today: "2026-11-25" })!;
const api = () => testApi(fakeTransport({}).transport);
const plain = { urls: { sized: "https://example.test/sized.jpg", original: "https://example.test/original.jpg" }, credit: { kind: "official" as const, sourceUrl: "https://example.test/source" } };

describe("строка под шапкой", () => {
  it("все шаги пройдены: «Поступление завершено» и вся полоса зелёная", async () => {
    const malaysia = view("MY");
    const done = Object.fromEntries(malaysia.steps.map((step) => [step.id, step.optional ? "optional" : "done"] as const));
    await renderPortal(<JourneySection view={malaysia} progress={done} source="saved" readFailed={false} assisted hero={() => null} />, api());
    expect(within(screen.getByTestId("journey-complete")).getByText("Поступление завершено")).toBeTruthy();
    expect(screen.getAllByTestId("meter-done", { includeHiddenElements: true })).toHaveLength(malaysia.steps.length);
    expect(screen.queryByTestId("journey-now")).toBeNull();
    // «Все шаги» стоят в конце полосы, а не рядом со «Сменить страну»
    expect(within(screen.getByTestId("journey-now-row")).getByTestId("journey-fold")).toBeTruthy();
  });

  it("дело закрыто (`closed`): «Поступление завершено» без полосы и без отметок шагов", async () => {
    const malaysia = view("MY");
    await renderPortal(<JourneySection view={malaysia} progress={timelineStepProgress(malaysia.steps, "closed")} stage="closed" source="saved" readFailed={false} assisted hero={() => null} />, api());
    expect(screen.getByTestId("journey-complete")).toBeTruthy();
    expect(screen.queryByTestId("meter-done", { includeHiddenElements: true })).toBeNull();
    expect(screen.getAllByTestId("journey-fold")).toHaveLength(1);
  });

  it("нет прогресса: строки нет, «Все шаги» стоят в шапке рядом со «Сменить страну»; путь свёрнут", async () => {
    await renderPortal(<JourneySection view={view("MY")} progress={null} source="saved" readFailed={false} assisted={false} hero={() => null} />, api());
    expect(screen.queryByTestId("journey-now-row")).toBeNull();
    const hero = screen.getByTestId("home-hero");
    expect(within(hero).getByTestId("journey-fold")).toBeTruthy();
    expect(within(hero).getByTestId("change-country")).toBeTruthy();
    expect(screen.queryByTestId("journey-body")).toBeNull();
  });

  it("раскрытый путь начинается с пояснения срока набора (в шапке-приветствии ему нет места)", async () => {
    const malaysia = view("MY");
    await renderPortal(<JourneySection view={malaysia} progress={null} source="saved" readFailed={false} assisted={false} hero={() => null} initiallyUnfolded />, api());
    await screen.findByTestId("journey-body");
    if (malaysia.intake.note) expect(screen.getByTestId("journey-intake-note")).toHaveTextContent(malaysia.intake.note);
    else expect(screen.queryByTestId("journey-intake-note")).toBeNull();
  });
});

describe("шапка с фото и без", () => {
  it("с фото шапка получает onPhoto=true и «©»; не загрузилось - onPhoto=false и плашка", async () => {
    const seen: boolean[] = [];
    await renderPortal(
      <JourneySection view={view("MY")} progress={null} source="saved" readFailed={false} assisted={false} photo={plain} hero={(onPhoto) => { seen.push(onPhoto); return null; }} />,
      api(),
    );
    const photo = screen.getByTestId("hero-photo", { includeHiddenElements: true });
    expect(screen.getByTestId("hero-credit")).toBeTruthy();
    expect(seen.at(-1)).toBe(true);
    await fireEvent(photo, "error", { nativeEvent: { error: "x" } }); // копия -> оригинал
    await fireEvent(screen.getByTestId("hero-photo", { includeHiddenElements: true }), "error", { nativeEvent: { error: "x" } }); // оригинал -> плашка
    expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("hero-credit")).toBeNull();
    expect(seen.at(-1)).toBe(false);
  });

  it("без фото шапка сразу плашка: onPhoto=false", async () => {
    const seen: boolean[] = [];
    await renderPortal(<JourneySection view={view("MY")} progress={null} source="saved" readFailed={false} assisted={false} hero={(onPhoto) => { seen.push(onPhoto); return null; }} />, api());
    expect(seen.every((value) => value === false)).toBe(true);
    expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull();
  });

  it("сменить страну: подсказка выбора начинается с подписи источника страны", async () => {
    await renderPortal(<JourneySection view={view("MY")} progress={null} source="case" readFailed={false} assisted hero={() => null} />, api());
    expect(screen.queryByText(/Страна из вашего дела/)).toBeNull();
    await fireEvent.press(screen.getByTestId("change-country"));
    expect(screen.getByText("Страна из вашего дела. Путь обновится сразу после выбора.")).toBeTruthy();
  });
});

describe("путь Китая из общего файла cn.json (веб #1512)", () => {
  // Тест поведения (AGENTS.md, «Tests Check Behaviour, Not Source Text»): приложение показывает ровно то, что лежит в общем файле
  // контента, без слепка версии и отдельных фраз. Правка текста таймлайна этот тест не ломает, пропавший пункт или ссылка - ломает.
  it("приложение показывает тот же путь, что веб: версия, шаги и пункты общего файла", () => {
    const china = view("CN");
    const shared = COUNTRY_TIMELINES.cn!;
    expect(china.contentVersion).toBe(shared.contentVersion);
    expect(china.steps.map((step) => step.id)).toEqual(shared.steps.map((step) => step.id));
    expect(china.steps.map((step) => step.items.map((item) => item.id))).toEqual(shared.steps.map((step) => step.checklist.map((item) => item.id)));
  });

  it.each(["ru", "ky"] as const)("%s: каждый пункт, примечание и ссылка общего файла видны в раскрытых шагах", async (locale) => {
    const china = view("CN", locale);
    await renderPortal(<JourneySection view={china} progress={null} source="saved" readFailed={false} assisted={false} hero={() => null} initiallyUnfolded />, api(), locale);
    await screen.findByTestId("journey-body");
    for (const step of china.steps) await fireEvent.press(screen.getByTestId(`step-toggle-${step.id}`));
    for (const step of china.steps) {
      for (const item of step.items) {
        expect(screen.getAllByText(item.text).length).toBeGreaterThan(0);
        if (item.note) expect(screen.getAllByText(item.note).length).toBeGreaterThan(0);
      }
      for (const link of step.items.flatMap((item) => item.links)) expect(String(screen.getByTestId(`link-${link.id}`).props.accessibilityLabel).startsWith(link.label)).toBe(true);
    }
  });

  it("обязательный пункт - красная метка со словом «Обязательно», у остальных метки нет (решение владельца 03.12.2026)", async () => {
    const china = view("CN");
    await renderPortal(<JourneySection view={china} progress={null} source="saved" readFailed={false} assisted={false} hero={() => null} initiallyUnfolded />, api());
    await screen.findByTestId("journey-body");
    for (const step of china.steps) await fireEvent.press(screen.getByTestId(`step-toggle-${step.id}`));
    const items = china.steps.flatMap((step) => step.items);
    expect(items.some((item) => item.mustHaveLabel !== null)).toBe(true);
    for (const item of items) {
      const chip = screen.queryByTestId(`item-must-${item.id}`);
      if (item.mustHaveLabel === null) {
        expect(chip).toBeNull();
      } else {
        expect(within(screen.getByTestId(`item-${item.id}`)).getByText(item.mustHaveLabel)).toBeTruthy();
        expect(StyleSheet.flatten(chip!.props.style).backgroundColor).toBe(lightTokens.accent);
      }
    }
  });
});
