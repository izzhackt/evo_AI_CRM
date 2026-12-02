// Какие тесты видны в списках «Тестов» (`tests/catalog-visibility.ts`): профориентация только в «Профессиях» (замечание владельца 02.12.2026,
// «да, исправь это» 03.12.2026). Скрыт список, не сам тест: «Профессии» читают каталог целиком. Данные синтетические (фикстура каталога).
import { LIST_HIDDEN_TESTS, visibleCatalog } from "@/features/learning/tests/catalog-visibility";
import { ATTEMPT_ID, OTHER_ATTEMPT_ID, catalogFixture } from "@/test-fixtures/assessment";

const attempt = (id: string, instrumentKey: "english36" | "orvis92", status: "draft" | "completed") => ({
  attemptId: id,
  instrumentKey,
  version: "1.0.0",
  status,
  revision: 2,
  answeredCount: status === "completed" ? (instrumentKey === "orvis92" ? 92 : 36) : 5,
  questionCount: instrumentKey === "orvis92" ? 92 : 36,
  createdAt: "2026-11-09T09:00:00+00:00",
  updatedAt: "2026-11-09T22:05:00+00:00",
  completedAt: status === "completed" ? "2026-11-09T22:05:00+00:00" : null,
});

const mixed = () => ({
  instruments: [
    catalogFixture("english36", { completed: OTHER_ATTEMPT_ID }).instruments[0],
    catalogFixture("orvis92", { draft: ATTEMPT_ID }).instruments[0],
  ],
  attempts: [attempt(OTHER_ATTEMPT_ID, "english36", "completed"), attempt(ATTEMPT_ID, "orvis92", "draft")],
});

describe("видимость тестов в списках", () => {
  it("из списков скрыта только профориентация (`orvis92`)", () => {
    expect(LIST_HIDDEN_TESTS).toEqual(["orvis92"]);
  });

  it("убирает профориентацию и её попытки, английский с его попытками остаётся; входной каталог не меняется", () => {
    const input = mixed() as never;
    const shown = visibleCatalog(input);
    expect(shown.instruments.map((instrument) => instrument.instrumentKey)).toEqual(["english36"]);
    expect(shown.attempts.map((item) => item.attemptId)).toEqual([OTHER_ATTEMPT_ID]);
    expect((input as ReturnType<typeof mixed>).instruments).toHaveLength(2);
    expect((input as ReturnType<typeof mixed>).attempts).toHaveLength(2);
  });

  it("в каталоге только профориентация: ни тестов, ни попыток", () => {
    const only = { ...catalogFixture("orvis92", { completed: OTHER_ATTEMPT_ID }), attempts: [attempt(OTHER_ATTEMPT_ID, "orvis92", "completed")] } as never;
    expect(visibleCatalog(only)).toMatchObject({ instruments: [], attempts: [] });
  });

  it("без профориентации в каталоге ничего не теряется", () => {
    const english = { ...catalogFixture("english36", { draft: ATTEMPT_ID }), attempts: [attempt(ATTEMPT_ID, "english36", "draft")] } as never;
    expect(visibleCatalog(english)).toEqual(english);
  });
});
