// Чистые правила нового вида «Документов»: группы, порядок, дуги кольца и первая фраза подсказки.
import { arcPath, documentDue, firstSentence, groupCounts, groupDocuments, groupOf, ringArcs } from "@/features/documents/checklist-groups";

const doc = (status: "required" | "submitted" | "approved" | "correction_required" | "rejected", name: string = status) => ({ status, name });

describe("Группы чек-листа", () => {
  it("исправить и отклонён - одна группа «Нужно исправить»; порядок экрана: исправить, на проверке, не загружено, принято", () => {
    expect(groupOf("correction_required")).toBe("fix");
    expect(groupOf("rejected")).toBe("fix");
    expect(groupOf("submitted")).toBe("review");
    expect(groupOf("required")).toBe("missing");
    expect(groupOf("approved")).toBe("approved");
    const groups = groupDocuments([doc("approved"), doc("required", "a"), doc("rejected"), doc("required", "b"), doc("correction_required")]);
    expect(groups.map((group) => [group.kind, group.items.map((item) => item.name)])).toEqual([
      ["fix", ["rejected", "correction_required"]],
      ["missing", ["a", "b"]],
      ["approved", ["approved"]],
    ]);
    expect(groupCounts([doc("approved"), doc("rejected"), doc("submitted"), doc("required")])).toEqual({ fix: 1, review: 1, missing: 1, approved: 1 });
  });
});

describe("Кольцо сводки", () => {
  it("по дуге на документ в порядке принято, на проверке, исправить, не загружено; дуги с зазором и вместе с ним дают круг", () => {
    const arcs = ringArcs({ fix: 1, review: 2, missing: 3, approved: 1 });
    expect(arcs.map((arc) => arc.kind)).toEqual(["approved", "review", "review", "fix", "missing", "missing", "missing"]);
    const step = 360 / 7;
    arcs.forEach((arc, index) => {
      expect(arc.sweep).toBeCloseTo(step - 4, 6);
      expect(arc.start).toBeCloseTo(index * step + 2, 6);
    });
    // длинный список: зазор не больше трети дуги
    const many = ringArcs({ fix: 0, review: 0, missing: 40, approved: 0 });
    expect(many).toHaveLength(40);
    expect(many[0]!.sweep).toBeCloseTo(6, 6);
    expect(many[0]!.start).toBeCloseTo(1.5, 6);
  });

  it("один документ - целое кольцо без зазора; пустой список - дуг нет", () => {
    expect(ringArcs({ fix: 0, review: 0, missing: 0, approved: 0 })).toEqual([]);
    const [only] = ringArcs({ fix: 0, review: 0, missing: 1, approved: 0 });
    expect(only).toEqual({ kind: "missing", start: 0, sweep: 360 });
    expect(arcPath(56, 49, only!)).toMatch(/^M 56\.000 7\.000 A 49 49 0 1 1 56\.000 105\.000 A 49 49 0 1 1 56\.000 7\.000$/);
  });

  it("путь дуги начинается в 12 часов и идёт по часовой стрелке", () => {
    expect(arcPath(56, 49, { start: 0, sweep: 90 })).toBe("M 56.000 7.000 A 49 49 0 0 1 105.000 56.000");
    expect(arcPath(56, 49, { start: 0, sweep: 270 })).toContain(" 0 1 1 ");
  });
});

describe("Срок документа", () => {
  const NOW = Date.parse("2026-11-30T09:00:00Z");
  const due = (status: Parameters<typeof groupOf>[0], deadline: string | null) => documentDue({ status, deadline }, NOW);

  it("впереди - в строке и не просрочен; прошёл - просрочен, пока файл ждут от студента (не загружен, исправить, отклонён)", () => {
    for (const status of ["required", "correction_required", "rejected", "submitted"] as const) expect(due(status, "2026-12-15T03:00:00Z")).toEqual({ overdue: false, inRow: true });
    for (const status of ["required", "correction_required", "rejected"] as const) expect(due(status, "2026-11-30T08:59:00Z")).toEqual({ overdue: true, inRow: true });
  });

  it("на проверке после срока файл уже прислан: не просрочен и в строке не стоит; у принятого, без срока и с битым сроком - ничего", () => {
    expect(due("submitted", "2026-11-01T03:00:00Z")).toEqual({ overdue: false, inRow: false });
    expect(due("approved", "2026-12-15T03:00:00Z")).toBeNull();
    expect(due("required", null)).toBeNull();
    expect(due("required", "не дата")).toBeNull();
  });
});

describe("Первая фраза подсказки", () => {
  it("до точки, вопроса или восклицания с пробелом после; без них - вся строка", () => {
    expect(firstSentence("Все страницы с оценками. Если ещё учитесь — текущие оценки.")).toBe("Все страницы с оценками.");
    expect(firstSentence("Разворот с фото и данными: все углы и буквы видны, без бликов.")).toBe("Разворот с фото и данными: все углы и буквы видны, без бликов.");
    expect(firstSentence("  Принесите оригинал  ")).toBe("Принесите оригинал");
    expect(firstSentence("Нужен IELTS 6.5 или выше! Скан результата.")).toBe("Нужен IELTS 6.5 или выше!");
  });
});
