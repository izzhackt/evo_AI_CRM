// Правило 3 CLAUDE.md (терпимое чтение, строгая запись): новое поле в ответе
// сервера не ломает уже установленное приложение, а намерения, которые
// приложение само отправляет, по-прежнему проверяются строго.
import {
  parseCatalogPreparationIntent,
  parseCatalogPreparationReceipt,
  parseCatalogPreparations,
} from "@web/lib/portal/catalog-preparations";

import { preparationItem, selectReceipt, twelvePrograms } from "@/test-fixtures/programs";
import { STUDENT_CASE_ID, uuidN } from "@/test-fixtures/universities";

const programs = twelvePrograms();
const item = preparationItem({ n: 1, programs, programId: "cs-b" });
const intent = {
  studentCaseId: STUDENT_CASE_ID,
  institutionId: item.institutionId,
  programId: item.programId,
  intakeId: item.intakeId!,
  publicationVersion: 3,
  requestId: uuidN(9, "dddddddd"),
};

describe("список выбранных программ", () => {
  it("лишний ключ строки не меняет результат разбора", () => {
    const expected = parseCatalogPreparations([item], STUDENT_CASE_ID);
    expect(expected).toHaveLength(1);
    expect(parseCatalogPreparations([{ ...item, newServerField: "x" }], STUDENT_CASE_ID)).toEqual(expected);
  });

  it("без нужного ключа или с неверным значением список не принимается", () => {
    const { applicationVersion: _missing, ...withoutVersion } = item;
    expect(parseCatalogPreparations([withoutVersion], STUDENT_CASE_ID)).toBeNull();
    expect(parseCatalogPreparations([{ ...item, applicationVersion: "0" }], STUDENT_CASE_ID)).toBeNull();
  });
});

describe("квитанция выбора", () => {
  it("лишний ключ квитанции не делает сохранённый выбор ошибкой", () => {
    const receipt = selectReceipt(item, { p_request_id: intent.requestId });
    const expected = parseCatalogPreparationReceipt(receipt, intent);
    expect(expected).not.toBeNull();
    expect(parseCatalogPreparationReceipt({ ...receipt, newServerField: 1 }, intent)).toEqual(expected);
    expect(parseCatalogPreparationReceipt({ ...receipt, requestId: uuidN(8, "dddddddd") }, intent)).toBeNull();
  });
});

describe("намерение остаётся строгим", () => {
  it("лишний ключ в намерении отклоняется", () => {
    expect(parseCatalogPreparationIntent(intent)).toEqual(intent);
    expect(parseCatalogPreparationIntent({ ...intent, extra: 1 })).toBeNull();
  });
});
