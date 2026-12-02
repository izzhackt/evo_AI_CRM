// «Профессии» как на сайте (#1446, #1447): «Подходят вам», поиск и группы, «Где учиться в EVO» с ценой,
// набором и избранным. Чтения идут по настоящему пути приложения (RPC-слой, разборщики веба) на поддельном
// транспорте; данные синтетические.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { AccessibilityInfo, Alert, Linking, Platform, StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { getPortalStrings } from "@web/lib/portal/i18n";
import { topProfessionMatches } from "@web/lib/portal/profession-guide";
import { parseProfessionCards } from "@web/lib/portal/professions";
import { parseStudentUniversityIndexResponse } from "@web/lib/portal/university-index";

import { PortalApiProvider } from "@/api/PortalApi";
import { CARD_RADIUS } from "@/features/hub/parts";
import { loadProfessionPrograms } from "@/features/learning/professions/api";
import { institutionIdsForRefs, monthLabel, orvisProfileFromAttempt, resolveProgramRows, tuitionLabel } from "@/features/learning/professions/model";
import { ProfessionCardScreen } from "@/features/learning/professions/ProfessionCardScreen";
import { ProfessionsScreen } from "@/features/learning/professions/ProfessionsScreen";
import { normalizeAssessmentAttempt } from "@/features/learning/tests/assessment-decode";
import { LangProvider } from "@/i18n/LangProvider";
import { RpcError } from "@/lib/rpc";
import { ThemeProvider } from "@/theme/ThemeProvider";
import { darkTokens, lightTokens } from "@/theme/tokens.generated";
import { renderPortal, testApi, testClient } from "@/test-fixtures/render";
import { failure, fakeTransport, universityContent, uuidN } from "@/test-fixtures/universities";
import { indexBody } from "@/test-fixtures/university-index";

/** Стиль узла одним объектом (массивы стилей и `null` складываются). */
const flatStyle = (style: unknown) => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;

// Что сейчас в стеке «Профессий»: по нему вход в Эви решает, класть ли экран или вернуться к уже открытому.
let mockStackRoutes: { name: string }[] = [{ name: "index" }];
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ getState: () => ({ routes: mockStackRoutes }) }),
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => false, setParams: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn() },
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => false, navigate: jest.fn() }),
}));
// Робот входа в Эви стоит (он неподвижный), но тема точек и лиц не мешает проверкам списка.
jest.mock("@/ui/useReduceMotion", () => ({ useReduceMotion: () => true }));
type RobotProps = { testID?: string; face: string; settled?: boolean; still?: boolean; size?: number };
const mockRobots: RobotProps[] = [];
jest.mock("@/features/learning/evi/EviRobot", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    ...jest.requireActual("@/features/learning/evi/EviRobot"),
    EviRobot: (props: RobotProps) => {
      mockRobots.push({ ...props });
      return React.createElement(View, { testID: props.testID ?? "evi-robot", accessibilityElementsHidden: true });
    },
  };
});
jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-file-system", () => {
  const files = new Map<string, string>();
  class Directory {
    exists = true;
    create() {}
    delete() {
      files.clear();
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = parts.map((part) => (typeof part === "string" ? part : "dir")).join("/");
    }
    get exists() {
      return files.has(this.uri);
    }
    create() {
      files.set(this.uri, "");
    }
    write(text: string) {
      files.set(this.uri, text);
    }
    async text() {
      return files.get(this.uri) ?? "";
    }
    delete() {
      files.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { cache: "cache" }, __files: files };
});

// Есть ли у сервера ключ Эви: ответ GET того же маршрута. Сети нет - подмена `fetch` на границе приложения.
const eviAnswer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
let eviFetch: () => Promise<Response> = eviAnswer({ available: true });
const realFetch = globalThis.fetch;
const fetchMock = jest.fn((_url: string, _init?: RequestInit) => eviFetch());
beforeEach(() => {
  jest.requireMock("expo-file-system").__files.clear();
  jest.mocked(router.navigate).mockClear();
  jest.mocked(router.dismissTo).mockClear();
  mockStackRoutes = [{ name: "index" }];
  mockRobots.length = 0;
  eviFetch = eviAnswer({ available: true });
  fetchMock.mockClear();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
// Запросы, которые экран не дожидался (ключ Эви, избранное), доигрывают внутри act, пока экран ещё на месте.
afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  jest.restoreAllMocks();
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const CARD_A = uuidN(1, "dddddddd");
const CARD_B = uuidN(2, "dddddddd");
const CARD_C = uuidN(3, "dddddddd");
const CARD_D = uuidN(4, "dddddddd");
const CARD_E = uuidN(5, "dddddddd");
const ATTEMPT = uuidN(7, "eeeeeeee");

const summary = (id: string, key: string, ru: string, scales: string[], summaryRu: string | null = null) => ({
  cardId: id, cardKey: key, version: "1.1.0", titleRu: ru, titleKy: `${ru} (ky)`, orvisScales: scales, summaryRu, summaryKy: summaryRu ? `${summaryRu} (ky)` : null,
});

const CARDS = {
  cards: [
    summary(CARD_A, "analyst", "Аналитик данных", ["analysis", "erudition"], "Ищет закономерности в данных."),
    summary(CARD_B, "designer", "Дизайнер", ["creativity"]),
    summary(CARD_C, "engineer", "Инженер", ["production", "analysis"]),
    summary(CARD_D, "teacher", "Учитель", ["altruism"]),
    summary(CARD_E, "manager", "Менеджер", ["leadership", "organization"]),
  ],
};

/** Завершённый orvis92 с высоким интересом к анализу и эрудиции; остальные шкалы низкие. */
function orvisAttempt() {
  const questions = Array.from({ length: 92 }, (_, i) => ({ id: `q${i}`, prompt: `Утверждение ${i}`, options: [{ id: "a", label: "Да" }, { id: "b", label: "Нет" }] }));
  const mean: Record<string, number> = { analysis: 4.8, erudition: 4.4, production: 3.2, creativity: 2, altruism: 1.5, leadership: 1.2, organization: 1.4, adventure: 1 };
  return {
    attemptId: ATTEMPT, instrumentKey: "orvis92", versionId: uuidN(8, "eeeeeeee"), version: "1", locale: "ru", status: "completed", revision: 3,
    metadata: { title: "Тест интересов", description: "Синтетический", instructions: ["Отвечайте"], limitations: ["Ориентир"] },
    questions, answers: Object.fromEntries(questions.map((q) => [q.id, "a"])),
    result: {
      instrumentKey: "orvis92", version: "1", answeredCount: 92, questionCount: 92, completedAt: "2026-11-01T10:00:00+00:00",
      metadata: { title: "Тест интересов", description: "Синтетический", instructions: ["Отвечайте"], limitations: ["Ориентир"] },
      orvis: { scales: Object.entries(mean).map(([scale, m]) => ({ scale, rawSum: Math.round(m * 10), itemCount: 10, mean: m })), topScales: ["analysis", "erudition"] },
    },
    createdAt: "2026-11-01T09:00:00+00:00", updatedAt: "2026-11-01T10:00:00+00:00", completedAt: "2026-11-01T10:00:00+00:00",
  };
}

const catalogWithTest = {
  instruments: [{ instrumentKey: "orvis92", versionId: uuidN(8, "eeeeeeee"), version: "1", locale: "ru", metadata: { title: "Тест интересов", description: "Синтетический", instructions: ["Отвечайте"], limitations: ["Ориентир"] }, questionCount: 92, draftAttemptId: null, latestCompletedAttemptId: ATTEMPT }],
  attempts: [],
};
const catalogNoTest = { instruments: [{ ...catalogWithTest.instruments[0], latestCompletedAttemptId: null }], attempts: [] };

const baseHandlers = (withTest: boolean) => ({
  profession_cards_v1: CARDS,
  student_assessments_v1: withTest ? catalogWithTest : catalogNoTest,
  student_assessment_attempt_v1: orvisAttempt(),
});

describe("модель: профиль теста и «Подходят вам»", () => {
  it("профиль собирается из шкал собственной попытки; нет шкал или попытки - null", () => {
    const profile = orvisProfileFromAttempt(normalizeAssessmentAttempt(orvisAttempt()));
    expect(profile?.means.analysis).toBe(4.8);
    expect(profile?.topScales).toEqual(["analysis", "erudition"]);
    expect(orvisProfileFromAttempt(null)).toBeNull();
    expect(orvisProfileFromAttempt(undefined)).toBeNull();
  });

  it("три лучших совпадения с процентом по формуле веба", () => {
    const profile = orvisProfileFromAttempt(normalizeAssessmentAttempt(orvisAttempt()))!;
    const top = topProfessionMatches(parseProfessionCards(CARDS), profile);
    expect(top.map((match) => match.card.cardKey)).toEqual(["analyst", "engineer", "designer"]);
    // analysis 4.8 и erudition 4.4: ((3.8 + 3.4) / 2) / 4 = 90 %.
    expect(top[0]?.percent).toBe(90);
    expect(top[0]?.reasons).toEqual(["analysis", "erudition"]);
  });
});

const REF_FOUND = { institution_photo_key: "apu", program_hint: "Информатика" };
const REF_NO_PROGRAM = { institution_photo_key: "apu", program_hint: "Нет такой программы" };
const REF_NO_UNI = { institution_photo_key: "sunway-x", program_hint: "Информатика" };

function detail(extra: Record<string, unknown> = {}) {
  return {
    university: { id: uuidN(1), version: 3, publishedAt: "2026-10-01T00:00:00+00:00", content: { ...universityContent("Университет Зета"), photoKey: "apu" } },
    country: { code: "MY", name: { ru: "Малайзия", ky: "Малайзия (ky)" } },
    city: null,
    favored: false,
    openConsultation: null,
    preparations: null,
    costs: {
      rows: [
        { id: uuidN(50), kind: "tuition", period: "year", studyLevel: "bachelor", programId: null, teachingLanguage: "en", currency: "MYR", exponent: 2, amountMinMinor: 3500000, amountMaxMinor: null, usdApproxMin: 7500, usdApproxMax: null, academicYear: "2026/27", note: null, source: { kind: "agency", url: null }, verifiedOn: "2026-10-16" },
      ],
      fxRates: [{ currency: "MYR", unitsPerUsd: 4.67, asOf: "2026-10-16", sourceName: "Central Bank of Malaysia" }],
    },
    ...extra,
  };
}

const CARD_BODY = {
  cardId: CARD_A, cardKey: "analyst", version: "1.1.0",
  body: {
    id: "analyst", title_ru: "Аналитик данных", title_ky: "Маалымат талдоочу", orvis_scales: ["analysis", "erudition"],
    day_in_work_ru: "Разбирает таблицы и строит выводы.", day_in_work_ky: "Таблицаларды талдайт.",
    environment_ru: "Офис или дом.", environment_ky: "Кеңсе.",
    skills_ru: ["Статистика"], skills_ky: ["Статистика (ky)"],
    interesting_ru: ["Находить закономерности"], interesting_ky: ["Мыйзам ченемдүүлүк"],
    hard_ru: ["Рутина"], hard_ky: ["Рутина (ky)"],
    trial_task_ru: "Разберите таблицу продаж.", trial_task_ky: "Таблица.",
    study_directions_ru: ["Информатика"], study_directions_ky: ["Информатика (ky)"],
    linked_program_refs: [REF_FOUND, REF_NO_PROGRAM, REF_NO_UNI],
    sources: ["https://example.org/onet"],
    summary_ru: "Ищет закономерности в данных.", summary_ky: "Маалыматтарда мыйзам ченемдүүлүктү издейт.",
    school_subjects_ru: ["Математика"], school_subjects_ky: ["Математика (ky)"],
  },
};

describe("модель: «Где учиться в EVO»", () => {
  const index = parseStudentUniversityIndexResponse(indexBody("v1"));
  const universities = index && !index.notModified ? index.index.universities : [];
  const parsed = (value: unknown) => {
    const { transport } = fakeTransport({ student_university_detail_v1: value });
    return loadProfessionPrograms(transport, [REF_FOUND, REF_NO_PROGRAM, REF_NO_UNI], universities, new Date("2026-11-18T12:00:00Z"));
  };

  it("вуз ищется по ключу фото; повторы и чужие ключи не читаются", () => {
    expect(institutionIdsForRefs([REF_FOUND, REF_NO_PROGRAM, REF_NO_UNI], universities)).toEqual([uuidN(1)]);
  });

  it("цена, ближайший набор, избранное и честные строки без вуза и без программы", async () => {
    const rows = await parsed(detail({ favored: true }));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ institutionId: uuidN(1), programFound: true, favored: true, nextStartMonth: "2027-09" });
    expect(rows[0]?.tuition).toMatchObject({ currency: "MYR", usdMin: 7500 });
    expect(rows[1]).toMatchObject({ institutionId: uuidN(1), programFound: false, nextStartMonth: null });
    expect(rows[2]).toMatchObject({ institutionId: null, countryName: null, tuition: null });
  });

  it("вуз снят с публикации (42501) - строка без ссылки; иной сбой поднимается", async () => {
    const gone = fakeTransport({ student_university_detail_v1: failure("42501", 403) });
    const rows = await loadProfessionPrograms(gone.transport, [REF_FOUND], universities, new Date());
    expect(rows[0]).toMatchObject({ institutionId: null, programFound: false });
    const broken = fakeTransport({ student_university_detail_v1: new RpcError("server", "500", 500) });
    await expect(loadProfessionPrograms(broken.transport, [REF_FOUND], universities, new Date())).rejects.toBeTruthy();
    expect(await loadProfessionPrograms(broken.transport, [], universities, new Date())).toEqual([]);
  });

  it("подписи: валюта вуза с ориентиром USD, USD как есть, месяц набора на двух языках", () => {
    const tuition = { currency: "MYR", exponent: 2, minMinor: 3500000, maxMinor: null, usdMin: 7500, usdMax: null };
    expect(tuitionLabel(tuition, "ru", "≈ {amount}")).toBe("≈ $7\u00a0500");
    expect(tuitionLabel({ ...tuition, currency: "EUR", usdMin: null }, "ru", "≈ {amount}")).toBe("35\u00a0000 EUR");
    expect(tuitionLabel({ currency: "USD", exponent: 0, minMinor: 3000, maxMinor: 4200, usdMin: 3000, usdMax: 4200 }, "ru", "≈ {amount}")).toBe("$3\u00a0000–4\u00a0200");
    expect(monthLabel("2027-09", "ru")).toBe("Сентябрь 2027");
    expect(resolveProgramRows([REF_FOUND], [], new Date())[0]?.institutionName).toBeNull();
  });
});

describe("экран «Профессии»", () => {
  it("корень раздела: строка «‹ Ещё» над заголовком ведёт в «Ещё» (то же место, что «Назад» Android; `shell/sections.ts`)", async () => {
    const { transport } = fakeTransport(baseHandlers(false));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    const back = await screen.findByTestId("professions-back");
    expect(back).toHaveAccessibleName("Назад: Ещё");
    await fireEvent.press(back);
    expect(router.navigate).toHaveBeenCalledWith("/more");
  });

  it("«Подходят вам»: три карточки с процентом и причиной, справка раскрывается, карточка открывается", async () => {
    const { transport } = fakeTransport(baseHandlers(true));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("profession-matches")).toBeTruthy();
    expect(screen.getByTestId("match-percent-analyst").props.children.join("")).toBe("90%");
    expect(screen.getAllByTestId(/^match-[a-z]+$/)).toHaveLength(3);
    expect(screen.getByText("Сильные стороны: Анализ, Эрудиция")).toBeTruthy();
    expect(screen.queryByTestId("matches-help")).toBeNull();
    await fireEvent.press(screen.getByTestId("matches-help-toggle"));
    expect(screen.getByTestId("matches-help")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("match-analyst"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/professions/[cardId]", params: { cardId: CARD_A } });
  });

  it("без пройденного теста блока «Подходят вам» нет; фильтр по интересу его тоже прячет", async () => {
    const none = fakeTransport(baseHandlers(false));
    await renderPortal(<ProfessionsScreen />, testApi(none.transport));
    expect(await screen.findByTestId("profession-analyst")).toBeTruthy();
    expect(screen.queryByTestId("profession-matches")).toBeNull();
  });

  it("группы по основной шкале с числом профессий, поиск по названию и строке о работе", async () => {
    const { transport } = fakeTransport(baseHandlers(true));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("group-analysis")).toBeTruthy();
    expect(screen.getByTestId("group-creativity")).toBeTruthy();
    // Новый вид (01.12.2026): у заголовка группы число в сером кружке, а читалка слышит «Творчество, 1 профессия» одной фразой.
    expect(screen.getByTestId("group-heading-creativity").props.accessibilityLabel).toBe("Творчество, 1 профессия");
    expect(within(screen.getByTestId("group-heading-creativity")).getByText("1")).toBeTruthy();
    expect(screen.queryByText("1 профессия")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("professions-search"), "закономерност");
    await waitFor(() => expect(screen.queryByTestId("profession-designer")).toBeNull());
    expect(screen.getByTestId("profession-analyst")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("professions-search"), "zzz");
    expect(await screen.findByTestId("professions-search-empty")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("professions-search"), "");
    await fireEvent.press(await screen.findByTestId("filter-altruism"));
    expect(screen.queryByTestId("profession-matches")).toBeNull();
    expect(screen.getByTestId("profession-teacher")).toBeTruthy();
    expect(screen.queryByTestId("profession-analyst")).toBeNull();
  });

  it("KY: заголовки и названия на кыргызском", async () => {
    const { transport } = fakeTransport(baseHandlers(true));
    await renderPortal(<ProfessionsScreen />, testApi(transport), "ky");
    expect(await screen.findByText("Сизге туура келет")).toBeTruthy();
    expect(screen.getAllByText("Аналитик данных (ky)").length).toBeGreaterThan(0);
    expect(screen.getByTestId("group-heading-analysis").props.accessibilityLabel).toBe("Талдоо, 1 кесип");
    expect(screen.getByTestId("professions-search").props.placeholder).toBe("Кесип табуу");
  });
});

describe("экран профессии: «Где учиться в EVO»", () => {
  const handlers = (extra: Record<string, unknown> = {}) => ({
    profession_card_v1: CARD_BODY,
    student_university_index_v1: indexBody(),
    student_university_detail_v1: detail(),
    student_university_favorites_v1: [],
    set_university_favorite_v1: { institutionId: uuidN(1), favored: true, favoritesCount: 1 },
    ...extra,
  });

  it("программы: вуз-ссылка, цена, набор, страна; строки без вуза и без программы с пояснением", async () => {
    const t = fakeTransport(handlers());
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    expect(await screen.findByTestId("profession-programs")).toBeTruthy();
    expect(screen.getAllByText("Университет Зета")).toHaveLength(2);
    expect(screen.getByText("≈ $7\u00a0500")).toBeTruthy();
    expect(screen.getByText("Сентябрь 2027")).toBeTruthy();
    expect(screen.getAllByText("Малайзия").length).toBeGreaterThan(0);
    expect(screen.getByText(/Точной программы в карточке вуза сейчас нет/)).toBeTruthy();
    expect(screen.getByText(/Вуза с этой программой сейчас нет в каталоге/)).toBeTruthy();
    // Предметы, навыки и итог «чем занимается» на странице; «Подробнее» свёрнуто.
    expect(screen.getByText("• Математика")).toBeTruthy();
    expect(screen.getByTestId("profession-summary")).toBeTruthy();
    expect(screen.queryByTestId("profession-more")).toBeNull();
    expect(screen.getByTestId("profession-more-toggle").props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(screen.getByTestId("profession-more-toggle"));
    expect(screen.getByText("Разберите таблицу продаж.")).toBeTruthy();
    expect(screen.getByTestId("profession-more-toggle").props.accessibilityState).toMatchObject({ expanded: true });
    // Вуз открывается карточкой каталога.
    await fireEvent.press(screen.getAllByTestId(`program-uni-${uuidN(1)}`)[0]!);
    expect(router.push).toHaveBeenCalledWith(`/universities/${uuidN(1)}`);
  });

  it("избранное: сердечко пишет состояние вуза и меняет подпись", async () => {
    const t = fakeTransport(handlers());
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    await screen.findByTestId("profession-programs");
    // Две связи ведут в один вуз: сердечек два, состояние у них общее.
    const hearts = await screen.findAllByTestId(`program-fav-${uuidN(1)}`);
    expect(hearts).toHaveLength(2);
    const heart = hearts[0]!;
    expect(heart.props.accessibilityLabel).toBe("В избранное — Университет Зета");
    await fireEvent.press(heart);
    await waitFor(() => expect(t.calls.some((c) => c.name === "set_university_favorite_v1")).toBe(true));
    expect(t.calls.find((c) => c.name === "set_university_favorite_v1")?.args).toEqual({ p_institution_id: uuidN(1), p_favored: true });
    await waitFor(() => expect(screen.getAllByTestId(`program-fav-${uuidN(1)}`).map((n) => n.props.accessibilityLabel)).toEqual(Array(2).fill("Убрать из избранного — Университет Зета")));
  });

  it("условие лицензии CC BY 4.0: подпись «адаптировано EVO по сводке O*NET®» и ссылки на источник и условия остаются на странице", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const t = fakeTransport(handlers());
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    await screen.findByTestId("profession-programs");
    // подпись источника - лицензионное условие, а не пояснение: «Описание адаптировано EVO по сводке O*NET® (USDOL/ETA), лицензия CC BY 4.0…»
    expect(screen.getByText(/Описание адаптировано EVO по сводке O\*NET® \(USDOL\/ETA\), лицензия CC BY 4\.0/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Источник описания"));
    expect(open).toHaveBeenLastCalledWith("https://example.org/onet");
    await fireEvent.press(screen.getByText("Условия лицензии"));
    expect(open).toHaveBeenLastCalledWith("https://creativecommons.org/licenses/by/4.0/");
    open.mockRestore();
  });

  it("каталог недоступен: направления остаются текстом, как на сайте", async () => {
    const t = fakeTransport(handlers({ student_university_index_v1: failure("500", 500) }));
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    expect(await screen.findByTestId("profession-directions")).toBeTruthy();
    expect(screen.getByText("• Информатика")).toBeTruthy();
    expect(screen.queryByTestId("profession-programs")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 25.11.2026: верх «Профессий» как на вебе, фото профессий, без отметки «созвучно», избранное строкой

const GRANTED = { status: "granted", policyVersion: "2026-10-25", decidedAt: "2026-11-01T10:00:00Z", currentPolicyVersion: "2026-10-25" };
const DECLINED = { ...GRANTED, status: "declined" };
const withConsent = (consent: unknown, handlers: Record<string, unknown>) => ({ portal_ai_consent_get_v1: consent, ...handlers });
const heroRobot = () => [...mockRobots].reverse().find((props) => props.testID === "evi-hero-robot");

describe("верх «Профессий»: вход в Эви или карточка теста", () => {
  it("есть ключ на сервере и согласие: вход в Эви (робот, «Подбор с Эви», «Не знаешь, кем стать?»), карточки теста сверху нет", async () => {
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(true)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("professions-evi-open")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.getByText("Подбор с Эви")).toBeTruthy();
    expect(screen.getByText("Не знаешь, кем стать?")).toBeTruthy();
    // Поясняющей строки под заголовком нет (правило владельца 01.12.2026: заголовки, данные и кнопки); ключ в словаре веба остался.
    expect(screen.queryByText("Несколько вопросов — и три профессии из каталога")).toBeNull();
    expect(screen.getByText("Поговорить с Эви")).toBeTruthy();
    expect(heroRobot()).toMatchObject({ face: "happy", settled: true, still: true, size: 56 });
    expect(screen.queryByTestId("professions-test-open")).toBeNull();
    expect(screen.queryByText("Тест интересов")).toBeNull();
  });

  it("вопрос к серверу один: GET к порталу с Bearer, без тела и без чужих заголовков", async () => {
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(true)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await screen.findByTestId("professions-evi-open");
    await act(async () => undefined);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://portal.example.test/api/portal/mobile/evi");
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toEqual({ Accept: "application/json", Authorization: "Bearer synthetic-token" });
  });

  it("на сервере нет ключа Эви: вместо входа в Эви - карточка теста, как на вебе", async () => {
    eviFetch = eviAnswer({ available: false });
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(false)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("professions-test-open")).toBeTruthy();
    expect(screen.queryByTestId("professions-evi-open")).toBeNull();
    expect(screen.getByText("Не знаешь, кем стать?")).toBeTruthy();
    expect(screen.queryByText("Подбор с Эви")).toBeNull();
  });

  it("согласие на ИИ-помощников отозвано: карточка теста, Эви не предлагается (как на вебе), даже если ключ есть", async () => {
    const { transport } = fakeTransport(withConsent(DECLINED, baseHandlers(false)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("professions-test-open")).toBeTruthy();
    expect(screen.queryByTestId("professions-evi-open")).toBeNull();
  });

  it("не удалось узнать про ключ (старый сервер без GET, сбой сети, чужой ответ): Эви предлагается, как раньше", async () => {
    const outcomes: [string, () => Promise<Response>][] = [
      ["405 (маршрут только для POST)", eviAnswer({ error: "method_not_allowed" }, 405)],
      ["404", eviAnswer({}, 404)],
      ["500", eviAnswer({}, 500)],
      ["не та форма", eviAnswer({ available: "yes" })],
      ["не JSON", async () => new Response("<html>", { status: 200 })],
      ["обрыв сети", async () => { throw new TypeError("network"); }],
    ];
    for (const [, answer] of outcomes) {
      eviFetch = answer;
      fetchMock.mockClear();
      const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(false)));
      const view = await renderPortal(<ProfessionsScreen />, testApi(transport));
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await screen.findByTestId("professions-evi-open");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.getByTestId("professions-evi-open")).toBeTruthy();
      expect(screen.queryByTestId("professions-test-open")).toBeNull();
      await view.unmount();
    }
  });

  it("чтение согласия не удалось: Эви не прячется (сервер проверит согласие сам)", async () => {
    const { transport } = fakeTransport(withConsent(failure("XX000", 500), baseHandlers(false)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("professions-evi-open")).toBeTruthy();
  });

  it("вход в Эви: экран кладётся поверх каталога; если Эви уже в стеке (под другими экранами) - возврат к ней, второй не кладётся", async () => {
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(false)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("professions-evi-open"));
    expect(router.navigate).toHaveBeenCalledWith("/professions/evi");
    expect(router.dismissTo).not.toHaveBeenCalled();
    jest.mocked(router.navigate).mockClear();
    mockStackRoutes = [{ name: "index" }, { name: "evi" }, { name: "index" }];
    await fireEvent.press(screen.getByTestId("professions-evi-open"));
    expect(router.dismissTo).toHaveBeenCalledWith("/professions/evi");
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("kyrgyz: подписи входа в Эви из общего словаря", async () => {
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(false)));
    await renderPortal(<ProfessionsScreen />, testApi(transport), "ky");
    const ky = getPortalStrings("professions", "ky");
    expect(await screen.findByText(ky["evi.heroAction"])).toBeTruthy();
    expect(screen.getByText(ky["tab.evi"])).toBeTruthy();
    expect(screen.getByText(ky.testTitle)).toBeTruthy();
    expect(screen.queryByText(ky["evi.heroMeta"])).toBeNull();
  });
});

describe("карточка теста интересов (когда Эви не предлагается)", () => {
  const UNAVAILABLE = { available: false };
  const DRAFT = uuidN(9, "eeeeeeee");
  const summary9 = (answered: number) => ({ attemptId: DRAFT, instrumentKey: "orvis92", version: "1", status: "draft", revision: 2, answeredCount: answered, questionCount: 92, createdAt: "2026-11-02T09:00:00+00:00", updatedAt: "2026-11-02T09:30:00+00:00", completedAt: null });
  const catalog = (over: { draft?: number | null; completed?: boolean }) => ({
    instruments: [{ ...catalogWithTest.instruments[0], draftAttemptId: over.draft == null ? null : DRAFT, latestCompletedAttemptId: over.completed ? ATTEMPT : null }],
    attempts: over.draft == null ? [] : [summary9(over.draft)],
  });
  const open = async (assessments: unknown) => {
    eviFetch = eviAnswer(UNAVAILABLE);
    const { transport } = fakeTransport(withConsent(GRANTED, { ...baseHandlers(false), student_assessments_v1: assessments }));
    return renderPortal(<ProfessionsScreen />, testApi(transport));
  };

  it("не начат: «Тест интересов», «92 утверждения · около 10 минут», без полосы, одна кнопка «Пройти тест»", async () => {
    await open(catalog({}));
    const button = await screen.findByTestId("professions-test-open");
    expect(screen.getByText("Тест интересов")).toBeTruthy();
    expect(screen.getByText("92 утверждения · около 10 минут")).toBeTruthy();
    expect(screen.getByText("Пройти тест")).toBeTruthy();
    expect(screen.queryByTestId("test-hero-progress")).toBeNull();
    expect(screen.queryByTestId("professions-test-result")).toBeNull();
    // Новый вид: белая карточка без рамки, подпись над заголовком серая (не красная капитель), красная только кнопка.
    const card = flatStyle(screen.getByTestId("test-hero").props.style);
    expect(card).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface, boxShadow: lightTokens.shadowCard });
    expect(card.borderWidth).toBeUndefined();
    expect(flatStyle(screen.getByText("Тест интересов").props.style)).toMatchObject({ color: lightTokens.text2 });
    expect(flatStyle(screen.getByText("Тест интересов").props.style).textTransform).toBeUndefined();
    expect(flatStyle(button.props.style).backgroundColor).toBe(lightTokens.accent);
    await fireEvent.press(button);
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "orvis92", from: "professions" } });
  });

  it("начат: «Отвечено», «12 из 92», полоса по доле и «Продолжить»", async () => {
    await open(catalog({ draft: 12 }));
    await screen.findByTestId("professions-test-open");
    expect(screen.getByText("Отвечено")).toBeTruthy();
    expect(screen.getByTestId("test-hero-count").props.children).toBe("12 из 92");
    // Полоса нового вида (`ProgressLine`): доля и для читалки, и шириной заполнения.
    expect(screen.getByTestId("test-hero-bar").props.accessibilityValue).toMatchObject({ min: 0, max: 92, now: 12 });
    expect(screen.getByTestId("test-hero-bar").props.accessibilityLabel).toBe("Отвечено: 12 из 92");
    expect(parseFloat(flatStyle(screen.getByTestId("test-hero-bar-fill").props.style).width as string)).toBeCloseTo((12 / 92) * 100, 5);
    expect(screen.getByText("Продолжить")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("professions-test-open"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "orvis92", from: "professions" } });
  });

  it("пройден: «Тест пройден», «92 из 92», полная полоса, главная «Открыть результат» (в «Тестах» профориентации нет) и «Пройти заново» второй", async () => {
    await open(catalog({ completed: true }));
    await screen.findByTestId("professions-test-open");
    expect(screen.getByText("Тест пройден")).toBeTruthy();
    expect(screen.getByTestId("test-hero-count").props.children).toBe("92 из 92");
    expect(flatStyle(screen.getByTestId("test-hero-bar-fill").props.style).width).toBe("100%");
    expect(screen.getByText("Пройти заново")).toBeTruthy();
    expect(screen.queryByText("Продолжить")).toBeNull();
    // «Пройти заново» - вторая кнопка (поверхность и линия), а не красная главная; «Тест пройден» - зелёным словом, как на «Учёбе».
    expect(flatStyle(screen.getByTestId("professions-test-open").props.style)).toMatchObject({ backgroundColor: lightTokens.surface, borderColor: lightTokens.line, borderWidth: 1 });
    expect(flatStyle(screen.getByText("Тест пройден").props.style).color).toBe(lightTokens.ok);
    // Результат открывается отсюда: красная главная кнопка, ведёт в тест с последней завершённой попыткой и меткой «Профессии».
    const result = screen.getByTestId("professions-test-result");
    expect(screen.getByText("Открыть результат")).toBeTruthy();
    expect(flatStyle(result.props.style).backgroundColor).toBe(lightTokens.accent);
    await fireEvent.press(result);
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "orvis92", attempt: ATTEMPT, from: "professions" } });
  });

  it("пройден и начат заново: «Отвечено 30 из 92», главная «Продолжить», «Открыть результат» второй кнопкой", async () => {
    await open(catalog({ draft: 30, completed: true }));
    await screen.findByTestId("professions-test-open");
    expect(screen.getByText("Отвечено")).toBeTruthy();
    expect(screen.getByTestId("test-hero-count").props.children).toBe("30 из 92");
    expect(screen.getByText("Продолжить")).toBeTruthy();
    expect(flatStyle(screen.getByTestId("professions-test-open").props.style).backgroundColor).toBe(lightTokens.accent);
    expect(flatStyle(screen.getByTestId("professions-test-result").props.style)).toMatchObject({ backgroundColor: lightTokens.surface, borderColor: lightTokens.line, borderWidth: 1 });
    await fireEvent.press(screen.getByTestId("professions-test-result"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "orvis92", attempt: ATTEMPT, from: "professions" } });
  });

  it("каталог тестов не прочитался: карточка ведёт в раздел без полосы, а не пропадает", async () => {
    eviFetch = eviAnswer(UNAVAILABLE);
    const { transport } = fakeTransport(withConsent(GRANTED, { profession_cards_v1: CARDS, student_assessments_v1: failure("XX000", 500) }));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByText("Пройти тест")).toBeTruthy();
    expect(screen.queryByTestId("test-hero-progress")).toBeNull();
  });

  it("kyrgyz: подписи из общего словаря", async () => {
    eviFetch = eviAnswer(UNAVAILABLE);
    const { transport } = fakeTransport(withConsent(GRANTED, { ...baseHandlers(false), student_assessments_v1: catalog({ draft: 12 }) }));
    await renderPortal(<ProfessionsScreen />, testApi(transport), "ky");
    expect(await screen.findByText("Улантуу")).toBeTruthy();
  });
});

describe("фото профессий", () => {
  const PHOTO_CARDS = {
    cards: [
      summary(CARD_A, "nurse", "Медсестра", ["altruism"], "Заботится о пациентах."),
      summary(CARD_B, "architect", "Архитектор", ["creativity"]),
      summary(CARD_C, "analyst", "Аналитик данных", ["analysis"]),
    ],
  };
  const handlers = (extra: Record<string, unknown> = {}) => withConsent(GRANTED, { ...baseHandlers(true), profession_cards_v1: PHOTO_CARDS, ...extra });
  const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

  it("у плитки каталога фото сверху на всю ширину (16:9), по ключу карточки; у профессии без файла фото нет, плитка прежняя", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("profession-nurse")).toBeTruthy();
    const photo = screen.getByTestId("tile-photo-nurse", { includeHiddenElements: true });
    expect(flat(photo.props.style)).toMatchObject({ width: "100%" });
    expect(flat(photo.props.style).aspectRatio).toBeCloseTo(16 / 9, 5);
    expect(screen.getByTestId("tile-photo-architect", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId("tile-photo-analyst", { includeHiddenElements: true })).toBeNull();
    // Фото украшение: читалка читает название, как раньше.
    expect(photo.props.accessible).toBe(false);
    expect(screen.getByTestId("profession-nurse").props.accessibilityLabel).toBe("Медсестра");
  });

  it("«Подходят вам»: то же фото у карточки совпадения, процент и причина на месте", async () => {
    const { transport } = fakeTransport(
      handlers({
        student_assessment_attempt_v1: (() => {
          const attempt = orvisAttempt();
          const mean = { altruism: 4.9, creativity: 4.5, analysis: 1, erudition: 1, production: 1, leadership: 1, organization: 1, adventure: 1 };
          return { ...attempt, result: { ...attempt.result, orvis: { scales: Object.entries(mean).map(([scale, m]) => ({ scale, rawSum: Math.round(m * 10), itemCount: 10, mean: m })), topScales: ["altruism", "creativity"] } } };
        })(),
      }),
    );
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("profession-matches")).toBeTruthy();
    expect(screen.getByTestId("match-photo-nurse", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId("match-photo-architect", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId("match-photo-analyst", { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId("match-percent-nurse").props.children.join("")).toMatch(/%$/u);
  });

  it("шапка страницы профессии: фото над текстом, без ожидания (eager), со скруглением карточки", async () => {
    const body = { ...CARD_BODY, cardKey: "nurse" };
    const { transport } = fakeTransport({ profession_card_v1: body, student_university_index_v1: indexBody(), student_university_detail_v1: detail(), student_university_favorites_v1: [] });
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(transport));
    const photo = await screen.findByTestId("profession-photo", { includeHiddenElements: true });
    expect(flat(photo.props.style).aspectRatio).toBeCloseTo(16 / 9, 5);
    // Скругление карточек нового вида (20), а не прежние 12.
    expect(flat(photo.props.style).borderRadius).toBe(CARD_RADIUS);
    expect(photo.props.priority).toBe("high");
    expect(photo.props.accessible).toBe(false);
  });

  it("страница профессии без файла фото: ничего не рисуется, остальное на месте", async () => {
    const { transport } = fakeTransport({ profession_card_v1: CARD_BODY, student_university_index_v1: indexBody(), student_university_detail_v1: detail(), student_university_favorites_v1: [] });
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(transport));
    expect(await screen.findByTestId("profession-summary")).toBeTruthy();
    expect(screen.queryByTestId("profession-photo", { includeHiddenElements: true })).toBeNull();
  });
});

describe("без отметки «созвучно вашим интересам» (веб убрал её в #1446)", () => {
  it("ни значка, ни приписки к названию для читалки, ни пояснения под списком - даже у студента с пройденным тестом", async () => {
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(true)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    expect(await screen.findByTestId("profession-analyst")).toBeTruthy();
    // Шкалы теста совпали бы с профессией «Аналитик»: раньше здесь был значок.
    expect(screen.queryByText("Созвучно вашим интересам")).toBeNull();
    expect(screen.queryByTestId("resonance")).toBeNull();
    expect(screen.queryByText(/Отметка по вашему результату теста интересов/u)).toBeNull();
    expect(screen.getByTestId("profession-analyst").props.accessibilityLabel).toBe("Аналитик данных");
    expect(screen.getByTestId("profession-designer").props.accessibilityLabel).toBe("Дизайнер");
  });
});

describe("избранное в «Где учиться в EVO»: слова, состояние для читалки, сбой строкой", () => {
  const handlers = (extra: Record<string, unknown> = {}) => ({
    profession_card_v1: CARD_BODY,
    student_university_index_v1: indexBody(),
    student_university_detail_v1: detail(),
    student_university_favorites_v1: [],
    set_university_favorite_v1: { institutionId: uuidN(1), favored: true, favoritesCount: 1 },
    ...extra,
  });
  const heartOf = async () => (await screen.findAllByTestId(`program-fav-${uuidN(1)}`))[0]!;
  const errorOf = () => screen.queryAllByTestId(`program-fav-error-${uuidN(1)}`);

  it("кнопка со словами: «В избранное», после нажатия «В избранном»; читалка слышит действие и название вуза и состояние", async () => {
    const t = fakeTransport(handlers());
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    const heart = await heartOf();
    expect(screen.getAllByText("В избранное").length).toBeGreaterThan(0);
    expect(heart.props.accessibilityRole).toBe("button");
    expect(heart.props.accessibilityState).toMatchObject({ selected: false });
    expect(heart.props.accessibilityLabel).toBe("В избранное — Университет Зета");
    await fireEvent.press(heart);
    await waitFor(() => expect(screen.getAllByText("В избранном").length).toBeGreaterThan(0));
    const pressed = (await screen.findAllByTestId(`program-fav-${uuidN(1)}`))[0]!;
    expect(pressed.props.accessibilityState).toMatchObject({ selected: true });
    expect(pressed.props.accessibilityLabel).toBe("Убрать из избранного — Университет Зета");
    expect(errorOf()).toHaveLength(0);
  });

  it("сбой записи: окна нет, под кнопкой строка «Не удалось сохранить. Нажмите ещё раз.», сердечко вернулось, строку объявляет читалка", async () => {
    jest.replaceProperty(Platform, "OS", "ios");
    const alert = jest.spyOn(Alert, "alert");
    const announce = AccessibilityInfo.announceForAccessibility as unknown as jest.Mock;
    announce.mockClear();
    const t = fakeTransport(handlers({ set_university_favorite_v1: failure("XX000", 500) }));
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    await fireEvent.press(await heartOf());
    await waitFor(() => expect(errorOf().length).toBeGreaterThan(0));
    const line = errorOf()[0]!;
    expect(line.props.children).toBe("Не удалось сохранить. Нажмите ещё раз.");
    expect(line.props.accessibilityRole).toBe("alert");
    expect(alert).not.toHaveBeenCalled();
    expect(announce).toHaveBeenCalledWith("Не удалось сохранить. Нажмите ещё раз.");
    expect((await heartOf()).props.accessibilityState).toMatchObject({ selected: false });
    // Следующее нажатие убирает строку (идёт новая попытка).
    t.calls.length = 0;
    await fireEvent.press(await heartOf());
    expect(t.calls.some((call) => call.name === "set_university_favorite_v1")).toBe(true);
  });

  it("список избранного не прочитался: кнопка всё равно есть (состояние - из карточки вуза); нажатие сперва перечитывает список и, пока он недоступен, ничего не пишет", async () => {
    const t = fakeTransport(handlers({ student_university_favorites_v1: failure("XX000", 500) }));
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    const heart = await heartOf();
    expect(heart).toBeTruthy();
    expect(screen.getAllByText("В избранное").length).toBeGreaterThan(0);
    const reads = () => t.calls.filter((call) => call.name === "student_university_favorites_v1").length;
    const before = reads();
    await fireEvent.press(heart);
    await waitFor(() => expect(errorOf().length).toBeGreaterThan(0));
    expect(reads()).toBeGreaterThan(before);
    expect(t.calls.some((call) => call.name === "set_university_favorite_v1")).toBe(false);
    expect(errorOf()[0]!.props.children).toBe("Не удалось сохранить. Нажмите ещё раз.");
  });

  it("список не прочитался сначала, а при нажатии прочитался: запись идёт, остальные сердечки не затираются неполным списком", async () => {
    let reads = 0;
    // Другое избранное студента (вуз 7): после чтения оно не должно пропасть из списка.
    const other = [{ institutionId: uuidN(7), createdAt: "2026-11-01T10:00:00+00:00" }];
    const t = fakeTransport(handlers({ student_university_favorites_v1: () => (++reads === 1 ? failure("XX000", 500) : other) }));
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    await fireEvent.press(await heartOf());
    await waitFor(() => expect(t.calls.some((call) => call.name === "set_university_favorite_v1")).toBe(true));
    expect(errorOf()).toHaveLength(0);
    expect(t.calls.find((call) => call.name === "set_university_favorite_v1")?.args).toEqual({ p_institution_id: uuidN(1), p_favored: true });
  });

  it("названия вуза и программы - на языке каталога для читалки (веб: lang=\"en\")", async () => {
    const t = fakeTransport(handlers());
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    await heartOf();
    expect(screen.getAllByTestId(`program-uni-${uuidN(1)}`)[0]!.props.accessibilityLanguage).toBe("en");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 01.12.2026: новый вид «Профессий» («Живой EVO»): белые карточки без рамки на сером, крупный заголовок, чипы без красного, пояснения
// под «?», и самый простой экран (правило владельца 01.12.2026: заголовки, данные и кнопки)

describe("новый вид каталога «Профессий»", () => {
  const openCatalog = async () => {
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(true)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    await screen.findByTestId("profession-analyst");
  };

  it("заголовок 30 pt под «‹ Ещё»; карточка профессии белая, радиус 20, мягкая тень, без рамки; метки интересов серыми чипами", async () => {
    await openCatalog();
    expect(flatStyle(screen.getByTestId("title-professions").props.style)).toMatchObject({ fontSize: 30, lineHeight: 36 });
    expect(screen.getByTestId("professions-back")).toBeTruthy();
    const card = flatStyle(screen.getByTestId("profession-analyst-card").props.style);
    expect(card).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface, boxShadow: lightTokens.shadowCard });
    expect(card.borderWidth).toBeUndefined();
    // Метка - слово серым на серой подложке, без своего цвета (интерес - не состояние и не тревога).
    const tag = within(screen.getByTestId("profession-analyst")).getByText("Анализ");
    expect(flatStyle(tag.props.style).color).toBe(lightTokens.text2);
    expect(flatStyle(tag.parent!.props.style).backgroundColor).toBe(lightTokens.bg);
    // Вход в Эви: та же карточка без рамки, подпись серая, красная только кнопка.
    const hero = flatStyle(screen.getByTestId("evi-hero").props.style);
    expect(hero).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface });
    expect(hero.borderWidth).toBeUndefined();
    expect(flatStyle(screen.getByText("Подбор с Эви").props.style).color).toBe(lightTokens.text2);
    expect(flatStyle(screen.getByTestId("professions-evi-open").props.style).backgroundColor).toBe(lightTokens.accent);
    // Ключей словаря на экране нет.
    expect(screen.queryByText(/^(scale|groupCount|evi|tab)\./u)).toBeNull();
  });

  it("поиск: подпись в поле и для читалки, видимой строки над полем нет; в фокусе граница цвета текста", async () => {
    await openCatalog();
    const field = screen.getByTestId("professions-search");
    expect(field.props.placeholder).toBe("Найти профессию");
    expect(field.props.accessibilityLabel).toBe("Найти профессию");
    expect(field.props.returnKeyType).toBe("search");
    expect(screen.queryByText("Найти профессию")).toBeNull();
    const frame = () => flatStyle(screen.getByTestId("professions-search-field").props.style);
    expect(frame()).toMatchObject({ backgroundColor: lightTokens.surface, borderColor: lightTokens.line, borderWidth: 1 });
    expect(frame().minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent(field, "focus");
    expect(frame().borderColor).toBe(lightTokens.text);
    await fireEvent(field, "blur");
    expect(frame().borderColor).toBe(lightTokens.line);
  });

  it("чипы интересов: выбранный тёмный с белой подписью, остальные белые с линией, красного нет; цель 44; у строки есть имя", async () => {
    await openCatalog();
    const chip = (id: string) => flatStyle(screen.getByTestId(`filter-chip-${id}`).props.style);
    expect(screen.getByTestId("filter-all").props.accessibilityState).toMatchObject({ selected: true });
    expect(chip("all")).toMatchObject({ backgroundColor: lightTokens.text, borderColor: lightTokens.text });
    expect(flatStyle(within(screen.getByTestId("filter-chip-all")).getByText("Все").props.style).color).toBe(lightTokens.surface);
    expect(chip("altruism")).toMatchObject({ backgroundColor: lightTokens.surface, borderColor: lightTokens.line });
    await fireEvent.press(screen.getByTestId("filter-altruism"));
    expect(screen.getByTestId("filter-altruism").props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId("filter-all").props.accessibilityState).toMatchObject({ selected: false });
    expect(chip("altruism").backgroundColor).toBe(lightTokens.text);
    for (const id of ["all", "leadership", "organization", "altruism", "creativity", "analysis", "production", "adventure", "erudition"]) {
      expect([lightTokens.accent, lightTokens.accentSoft]).not.toContain(chip(id).backgroundColor);
      expect(chip(id).borderColor).not.toBe(lightTokens.accent);
      expect(flatStyle(screen.getByTestId(`filter-${id}`).props.style).minHeight).toBe(44);
    }
    expect(screen.getByTestId("professions-filters").props.accessibilityLabel).toBe("Фильтр по интересам");
  });

  it("«Подходят вам»: откуда список и как считается процент - под «?», без нажатия строки нет; процент цветом текста; читалка слышит сильные стороны", async () => {
    await openCatalog();
    // «Подходят вам» ждёт ещё и чтения собственной попытки теста: блок появляется после каталога.
    const toggle = await screen.findByTestId("matches-help-toggle");
    expect(screen.queryByText("По результату теста интересов")).toBeNull();
    expect(toggle.props.accessibilityLabel).toBe("По результату теста интересов. Как считается процент");
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    expect(within(toggle).getByText("?")).toBeTruthy();
    await fireEvent.press(toggle);
    expect(screen.getByText("По результату теста интересов")).toBeTruthy();
    expect(screen.getByText(/а не назначение/u)).toBeTruthy();
    expect(screen.getByTestId("matches-help-toggle").props.accessibilityState).toMatchObject({ expanded: true });
    expect(flatStyle(screen.getByTestId("match-percent-analyst").props.style).color).toBe(lightTokens.text);
    expect(screen.getByTestId("match-analyst").props.accessibilityLabel).toBe("Аналитик данных. Совпадение 90%. Сильные стороны: Анализ, Эрудиция");
    expect(flatStyle(screen.getByTestId("match-analyst-card").props.style)).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface });
  });

  it("пустой фильтр: белая карточка с пояснением, что сделать; поиск без совпадений - строка, а не пустота", async () => {
    const { transport } = fakeTransport(withConsent(GRANTED, baseHandlers(false)));
    await renderPortal(<ProfessionsScreen />, testApi(transport));
    await screen.findByTestId("profession-analyst");
    await fireEvent.press(screen.getByTestId("filter-adventure"));
    const empty = await screen.findByTestId("professions-empty");
    expect(flatStyle(empty.props.style)).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface });
    expect(within(empty).getByText("По этому интересу пока нет карточек")).toBeTruthy();
    expect(within(empty).getByText("Уберите фильтр или выберите другой интерес.")).toBeTruthy();
  });

  it("тёмная тема: карточки и поле в цветах темы, без тени; выбранный чип светлый с тёмной подписью", async () => {
    const fake = fakeTransport(withConsent(GRANTED, baseHandlers(true)));
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider initial="dark">
          <LangProvider initial="ru">
            <PortalApiProvider api={testApi(fake.transport)} client={testClient()}>
              <ProfessionsScreen />
            </PortalApiProvider>
          </LangProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    await screen.findByTestId("profession-analyst");
    const card = flatStyle(screen.getByTestId("profession-analyst-card").props.style);
    expect(card.backgroundColor).toBe(darkTokens.surface);
    expect(card.boxShadow).toBeUndefined();
    expect(flatStyle(screen.getByTestId("evi-hero").props.style).boxShadow).toBeUndefined();
    expect(flatStyle(screen.getByTestId("filter-chip-all").props.style).backgroundColor).toBe(darkTokens.text);
    expect(flatStyle(within(screen.getByTestId("filter-chip-all")).getByText("Все").props.style).color).toBe(darkTokens.surface);
    expect(flatStyle(screen.getByTestId("professions-search-field").props.style).backgroundColor).toBe(darkTokens.surface);
    expect(flatStyle(screen.getByTestId("professions-search").props.style).color).toBe(darkTokens.text);
  });
});

describe("новый вид страницы профессии", () => {
  const handlers = { profession_card_v1: CARD_BODY, student_university_index_v1: indexBody(), student_university_detail_v1: detail(), student_university_favorites_v1: [] };

  it("белая карточка «о работе» с метками; предметы и навыки - списки в своих карточках под заголовками секций", async () => {
    const t = fakeTransport(handlers);
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    const about = await screen.findByTestId("profession-about");
    expect(flatStyle(about.props.style)).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface });
    expect(flatStyle(about.props.style).borderWidth).toBeUndefined();
    expect(within(about).getByText("Анализ")).toBeTruthy();
    expect(within(about).getByText("Эрудиция")).toBeTruthy();
    expect(within(about).getByTestId("profession-summary")).toBeTruthy();
    expect(within(about).getByText("Разбирает таблицы и строит выводы.")).toBeTruthy();
    expect(screen.getByText("Ключевые школьные предметы").props.accessibilityRole).toBe("header");
    expect(screen.getByText("Навыки").props.accessibilityRole).toBe("header");
    expect(screen.getByText("• Статистика")).toBeTruthy();
  });

  it("«Где учиться»: вуз - строка-переход со значком и шевроном, факты на серой подложке; у строки без вуза фактов нет, только оговорка", async () => {
    const t = fakeTransport(handlers);
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    await screen.findByTestId("profession-programs");
    const [found, noProgram] = screen.getAllByTestId("program-apu");
    expect(flatStyle(found!.props.style)).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface });
    const link = within(found!).getByTestId(`program-uni-${uuidN(1)}`);
    expect(link.props.accessibilityRole).toBe("link");
    expect(link.props.accessibilityLabel).toBe("Университет Зета. Информатика");
    expect(within(link).getByText("Университет Зета")).toBeTruthy();
    expect(within(link).getByText("Информатика")).toBeTruthy();
    // Цена, страна и набор - строками «подпись: значение» (читалка слышит их одной фразой).
    expect(within(found!).getByLabelText("Стоимость в год: ≈ $7 500")).toBeTruthy();
    expect(within(found!).getByLabelText("Страна: Малайзия")).toBeTruthy();
    expect(within(found!).queryByText("нет данных")).toBeNull();
    // Программа не найдена: страна есть, цены и набора нет - «нет данных», не ноль.
    expect(within(noProgram!).getAllByText("нет данных")).toHaveLength(2);
    // Вуза нет в каталоге: три «нет данных» ничего не сообщали бы - фактов и кнопки избранного нет, оговорка на месте.
    const missing = screen.getByTestId("program-sunway-x");
    expect(within(missing).queryByText("Страна")).toBeNull();
    expect(within(missing).queryByText("нет данных")).toBeNull();
    expect(within(missing).queryByText("В избранное")).toBeNull();
    expect(within(missing).getByText(/Вуза с этой программой сейчас нет в каталоге/u)).toBeTruthy();
    // Избранное - вторая кнопка с линией (не красная рамка), цель не меньше 44.
    const heart = within(found!).getByTestId(`program-fav-${uuidN(1)}`);
    expect(flatStyle(heart.props.style)).toMatchObject({ borderColor: lightTokens.line, backgroundColor: lightTokens.surface, borderRadius: 14 });
    expect(flatStyle(heart.props.style).minHeight as number).toBeGreaterThanOrEqual(44);
  });

  it("каталог вузов недоступен: направления списком в белой карточке", async () => {
    const t = fakeTransport({ ...handlers, student_university_index_v1: failure("500", 500) });
    await renderPortal(<ProfessionCardScreen cardId={CARD_A} />, testApi(t.transport));
    const directions = await screen.findByTestId("profession-directions");
    expect(flatStyle(directions.props.style)).toMatchObject({ borderRadius: CARD_RADIUS, backgroundColor: lightTokens.surface });
    expect(within(directions).getByText("• Информатика")).toBeTruthy();
  });
});
