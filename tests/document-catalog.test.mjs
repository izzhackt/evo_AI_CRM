import assert from "node:assert/strict";
import test from "node:test";

import {
  COUNTRY_DOCUMENT_CHECKLISTS, DOCUMENT_GROUPS, DOCUMENT_KIND_CATALOG, countryDocumentChecklist, documentChecklistKey, caseDocumentChecklistKey, documentGroupForLabel,
  documentGroupLabel, documentKindForLabel, documentKindHint, documentKindOf, isDocumentGroupCode, isDocumentKindCode,
} from "../src/lib/portal/document-catalog.ts";
import { DOCUMENT_KINDS, IMPORT_UNSORTED_GROUP_LABEL, classifiedGroupCode } from "../src/lib/document-classification.ts";
import { DOCUMENT_GUIDE_TYPES, documentGuideView } from "../src/lib/portal/document-guides.ts";
import {
  compareDocumentCatalogState, expectedDocumentCatalogState, parseDocumentCatalogState,
} from "../scripts/checks/check-document-catalog-sql.mjs";

// Один источник правды для документов дела (задача владельца 07.12.2026, миграция 406).

test("codes are permanent machine keys, one per kind and group", () => {
  const kinds = DOCUMENT_KIND_CATALOG.map((kind) => kind.code);
  const groups = DOCUMENT_GROUPS.map((group) => group.code);
  assert.equal(new Set(kinds).size, kinds.length);
  assert.equal(new Set(groups).size, groups.length);
  for (const code of [...kinds, ...groups]) assert.match(code, /^[a-z][a-z0-9_]{0,63}$/u);
  for (const kind of DOCUMENT_KIND_CATALOG) assert.ok(groups.includes(kind.group), `${kind.code}: unknown default group`);
});

test("the AI kinds, the guides and the sorting groups come from the catalog", () => {
  assert.equal(DOCUMENT_KINDS.length, 13);
  for (const kind of DOCUMENT_KINDS) assert.equal(kind.label, DOCUMENT_KIND_CATALOG.find((item) => item.code === kind.key).label);
  for (const type of DOCUMENT_GUIDE_TYPES) assert.ok(isDocumentKindCode(type), type);
  assert.equal(documentGroupLabel("import_unsorted"), IMPORT_UNSORTED_GROUP_LABEL);
  assert.equal(DOCUMENT_GROUPS.find((group) => group.code === "import_unsorted").selectable, false);
});

// 07.12.2026 (владелец): группы по этапам вместо смеси важности, условий и служебного (миграция 409).
test("groups are stages: six to choose plus the import group; the condition stays in the item name, not in a group", () => {
  assert.deepEqual(DOCUMENT_GROUPS.map((group) => [group.code, group.label, group.selectable]), [
    ["core", "Основные документы", true], ["admission", "Для поступления", true], ["visa", "Для визы", true],
    ["after_arrival", "После приезда", true], ["contracts_payments", "Договоры и оплата", true], ["other", "Другое", true],
    ["import_unsorted", IMPORT_UNSORTED_GROUP_LABEL, false],
  ]);
  for (const code of ["required", "bachelor", "if_studying", "under_18", "if_available", "additional", "student_documents"]) {
    assert.equal(isDocumentGroupCode(code), false, `${code} is retired`);
  }
  const groupOf = (code) => DOCUMENT_KIND_CATALOG.find((kind) => kind.code === code).group;
  for (const code of ["passport", "photo", "attestat", "transcript", "birth_certificate", "id_card", "parents_documents"]) assert.equal(groupOf(code), "core", code);
  for (const code of ["language_certificate", "csca_result", "motivation_letter", "recommendation_letter", "cv", "certified_translation",
    "study_certificate", "application_form", "police_certificate", "medical", "bank_statement", "parental_consent"]) assert.equal(groupOf(code), "admission", code);
  for (const code of ["contract", "payment_receipt", "university_contract", "university_payment_receipt"]) assert.equal(groupOf(code), "contracts_payments", code);
  // Условие осталось в названии пункта списка.
  const cn = countryDocumentChecklist("CN");
  assert.equal(cn.find((item) => item.kind === "birth_certificate").label, "Свидетельство о рождении, если вам нет 18 лет");
  assert.equal(cn.find((item) => item.kind === "birth_certificate").group, "core");
  assert.equal(cn.find((item) => item.kind === "police_certificate").group, "admission");
  for (const list of Object.values(COUNTRY_DOCUMENT_CHECKLISTS)) for (const item of list) assert.notEqual(item.group, "import_unsorted");
});

test("an accepted import file goes to the group of its kind; a custom name goes to «Другое»", () => {
  assert.equal(classifiedGroupCode("passport"), "core");
  assert.equal(classifiedGroupCode("medical"), "admission");
  assert.equal(classifiedGroupCode("payment_receipt"), "contracts_payments");
  assert.equal(classifiedGroupCode(null), "other");
});

test("a case without a direction takes it from the target country code, as the database does when it sets the list", () => {
  assert.equal(caseDocumentChecklistKey(null, "CN"), "CN");
  assert.equal(caseDocumentChecklistKey(undefined, " it "), "IT");
  assert.equal(caseDocumentChecklistKey("MY", null), "MY");
  assert.equal(caseDocumentChecklistKey("EUROPE", "CZ"), "CZ");
  assert.equal(caseDocumentChecklistKey("AE", "CN"), null, "the direction of the case wins over the country");
  for (const country of ["DE", "AE", "Китай", "", null]) assert.equal(caseDocumentChecklistKey(null, country), null, String(country));
});

test("lists: China and Malaysia by direction, Europe by target country (Italy, Czechia, Poland); others get none", () => {
  assert.equal(documentChecklistKey("CN", null), "CN");
  assert.equal(documentChecklistKey(" my ", "MY"), "MY");
  assert.equal(documentChecklistKey("EUROPE", " it "), "IT");
  assert.equal(documentChecklistKey("EUROPE", "CZ"), "CZ");
  assert.equal(documentChecklistKey("EUROPE", "PL"), "PL");
  for (const [direction, country] of [["EUROPE", "DE"], ["EUROPE", null], ["IT", "IT"], ["AE", "AE"], ["TR", null], [null, "IT"], ["", ""]]) {
    assert.equal(documentChecklistKey(direction, country), null, `${direction}/${country}`);
  }
  assert.deepEqual([["CN", 17], [" my ", 8], ["IT", 13], ["cz", 15], ["PL", 8]].map(([key]) => countryDocumentChecklist(key).length), [17, 8, 13, 15, 8]);
  for (const key of ["EUROPE", "DE", "AE", "TR", "", null, undefined]) assert.deepEqual(countryDocumentChecklist(key), []);
  for (const list of Object.values(COUNTRY_DOCUMENT_CHECKLISTS)) {
    assert.equal(new Set(list.map((item) => item.label)).size, list.length, "each item label once in a list");
    // Один вид дважды — два рекомендательных письма (454) и диплом рядом с аттестатом (455), во всех списках.
    const repeated = list.filter((item, index) => list.findIndex((other) => other.kind === item.kind) !== index);
    assert.deepEqual(repeated.map((item) => item.kind), ["attestat", "recommendation_letter"]);
    assert.match(repeated[0].label, /^Диплом/u);
    assert.ok(list.some((item) => item.label === "Рекомендательное письмо 1" && item.kind === "recommendation_letter"));
    for (const item of list) assert.equal(documentKindForLabel(item.label), item.kind, `${item.label} names its own kind`);
  }
});

test("the Europe lists are the owner's packages: no apostille item, and visa items only in Czechia", () => {
  const kinds = (key) => countryDocumentChecklist(key).map((item) => item.kind);
  assert.deepEqual(kinds("IT"), ["passport", "attestat", "attestat", "transcript", "certified_translation", "language_certificate", "motivation_letter",
    "recommendation_letter", "recommendation_letter", "cv", "birth_certificate", "photo", "cent_result"]);
  assert.deepEqual(kinds("CZ"), ["passport", "attestat", "attestat", "transcript", "recommendation_letter", "recommendation_letter",
    "application_form", "university_payment_receipt", "bank_statement", "parental_consent", "photo", "birth_certificate",
    "language_certificate", "study_certificate", "police_certificate"]);
  assert.deepEqual(kinds("PL"), ["passport", "attestat", "attestat", "language_certificate", "recommendation_letter", "recommendation_letter",
    "university_contract", "university_payment_receipt"]);
  for (const key of ["IT", "CZ", "PL"]) {
    for (const item of countryDocumentChecklist(key)) {
      assert.ok(["core", "admission", "contracts_payments", ...(key === "CZ" ? ["visa"] : [])].includes(item.group), `${key}: ${item.label}`);
      assert.doesNotMatch(item.label, /виз|апостиль/iu, `${key}: ${item.label}`);
    }
  }
  // The visa papers of Czechia (502 and 503, the owner 29.12.2026); in China the same kinds are admission papers.
  const visa = (key) => countryDocumentChecklist(key).filter((item) => item.group === "visa").map((item) => item.kind);
  assert.deepEqual(visa("CZ"), ["bank_statement", "parental_consent", "police_certificate"]);
  assert.deepEqual(visa("CN"), []);
  assert.notEqual(documentKindForLabel("Чек об оплате депозита за учёбу"), "payment_receipt");
  // The university's contract and receipt are not EVO's: «Договор» and «Чек об оплате» go to «Деньги» in the import review.
  assert.notEqual(documentKindForLabel("Договор с университетом"), "contract");
  assert.notEqual(documentKindForLabel("Чек об оплате контракта и application fee"), "payment_receipt");
});

test("every item added to the Czech list opens its Czech example (502)", () => {
  const example = (kind) => {
    const item = countryDocumentChecklist("CZ").find((entry) => entry.kind === kind);
    return documentGuideView({ requirementKey: item.kind, label: item.label }, "ru", "CZ")?.sampleSets[0]?.id;
  };
  assert.deepEqual(["application_form", "university_payment_receipt", "bank_statement", "parental_consent"].map(example),
    ["school-form-cz", "payment-cz", "bank-cz", "consent-cz"]);
  // The rest of the guide (503) has the examples shared by every country.
  assert.deepEqual(["birth_certificate", "language_certificate", "study_certificate", "police_certificate"].map(example),
    ["birth", "ielts", "study", "police"]);
});

test("an old item gets a kind only by its exact label or an explicit synonym", () => {
  assert.equal(documentKindForLabel("Загранпаспорт"), "passport");
  assert.equal(documentKindForLabel("  Паспорт "), "passport");
  assert.equal(documentKindForLabel("Банковская выписка"), "bank_statement");
  assert.equal(documentKindForLabel("Справка с места учёбы, если сейчас учитесь"), "study_certificate");
  assert.equal(documentKindForLabel("Сертификат по языку (IELTS, TOEFL), если есть"), "language_certificate");
  // «Рекомендательное письмо 2» с 454 — название пункта списков, поэтому это точное название вида.
  assert.equal(documentKindForLabel("Рекомендательное письмо 2"), "recommendation_letter");
  for (const label of ["паспорт", "Паспорт отца", "Рекомендательное письмо 3", "Scan 0001.pdf", "", "Другое…"]) {
    assert.equal(documentKindForLabel(label), null, label);
  }
  assert.equal(documentGroupForLabel(" Основные документы "), "core");
  assert.equal(documentGroupForLabel("Обязательные документы"), null, "a retired group label is not a group any more");
  assert.equal(documentGroupForLabel("Мои документы"), null);
});

test("a hint follows the kind code, so a renamed item keeps it; an item without a code works as before", () => {
  const passport = DOCUMENT_KIND_CATALOG.find((kind) => kind.code === "passport").hint;
  assert.equal(documentKindHint({ requirementKey: "passport", label: "Паспорт (скан)" }, "ru"), passport.ru);
  assert.equal(documentKindHint({ requirementKey: "passport", label: "Паспорт (скан)" }, "ky"), passport.ky);
  assert.equal(documentKindHint({ requirementKey: null, label: "Загранпаспорт" }, "ru"), passport.ru);
  assert.equal(documentKindHint({ requirementKey: null, label: "Паспорт (скан)" }, "ru"), null);
  // A template key that is not a kind code does not hide the label.
  assert.equal(documentKindOf({ requirementKey: "evo.passport.v1", label: "Фото" }), "photo");
  assert.equal(documentKindHint({ requirementKey: "csca_result", label: "Результаты CSCA" }, "ru"), null, "a kind without a hint");
});

test("the «Пример» guide finds a renamed item by its kind code", () => {
  const view = documentGuideView({ requirementKey: "study_certificate", label: "Справка (школа №5)" }, "ru", "CN");
  assert.equal(view?.typeKey, "study_certificate");
});

test("the database check passes on the catalog and names every drift", () => {
  const expected = expectedDocumentCatalogState();
  assert.deepEqual(compareDocumentCatalogState(structuredClone(expected)), []);
  const renamed = structuredClone(expected);
  renamed.checklists.CN[2].label = "Аттестат или транскрипт";
  assert.match(compareDocumentCatalogState(renamed).join("\n"), /список CN/u);
  const reordered = structuredClone(expected);
  reordered.kinds.reverse();
  assert.match(compareDocumentCatalogState(reordered).join("\n"), /виды.*другой порядок/u);
  const extraAlias = structuredClone(expected);
  extraAlias.aliases["Паспорт отца"] = "passport";
  assert.match(compareDocumentCatalogState(extraAlias).join("\n"), /точные названия видов.*Паспорт отца/u);
  const missingGroup = structuredClone(expected);
  missingGroup.groups.pop();
  assert.match(compareDocumentCatalogState(missingGroup).join("\n"), /группы/u);
  assert.deepEqual(compareDocumentCatalogState(null), ["состояние базы не прочитано"]);
  const output = `NOTICE: ignored\nDOCUMENT_CATALOG_STATE ${JSON.stringify(expected)}\n`;
  assert.deepEqual(parseDocumentCatalogState(output), expected);
  assert.throws(() => parseDocumentCatalogState("nothing"), /одна строка/u);
});

test("the database check compares values, not key order: jsonb of the database orders keys its own way", () => {
  const expected = expectedDocumentCatalogState();
  // What platform_document_catalog_state.sql prints: jsonb keeps keys sorted by length, then bytes.
  const reorder = (item) => Object.fromEntries(Object.entries(item).sort(([left], [right]) =>
    left.length - right.length || (left < right ? -1 : left > right ? 1 : 0)));
  const fromDatabase = {
    kinds: expected.kinds.map(reorder),
    groups: expected.groups.map(reorder),
    aliases: Object.fromEntries(Object.entries(expected.aliases).reverse()),
    checklists: Object.fromEntries(Object.entries(expected.checklists).map(([key, items]) => [key, items.map(reorder)])),
  };
  assert.deepEqual(Object.keys(fromDatabase.kinds[0]), ["code", "group", "label"], "the fixture really has another key order");
  assert.deepEqual(compareDocumentCatalogState(fromDatabase, expected), []);
  // A real drift is still found with the database key order.
  const drifted = structuredClone(fromDatabase);
  drifted.kinds[0].group = "other";
  drifted.checklists.MY[3].label = "Сертификат по языку";
  const problems = compareDocumentCatalogState(drifted, expected).join("\n");
  assert.match(problems, /виды: .*нет в базе: .*"code":"passport".*лишнее в базе: .*"group":"other"/u);
  assert.match(problems, /список MY/u);
});

test("the Documents tab shows stage groups in catalog order; a group without a code follows them in its own order", async () => {
  const { orderDocumentGroupsByStage } = await import("../src/lib/document-slot-choice.ts");
  const group = (title, ...codes) => ({ title, items: codes.map((groupCode) => ({ groupCode })) });
  const ordered = orderDocumentGroupsByStage([
    group("Импорт: не разобрано", "import_unsorted"), group("Мои документы", null), group("Другое", "other"),
    group("Для поступления", "admission"), group("Документы для поступления", null), group("Основные документы", "core"),
  ]);
  assert.deepEqual(ordered.map((item) => item.title),
    ["Основные документы", "Для поступления", "Другое", "Импорт: не разобрано", "Мои документы", "Документы для поступления"]);
});

test("every list keeps the attestat, the diploma and the transcript apart (455)", () => {
  const school = (key) => countryDocumentChecklist(key).filter((item) => item.kind === "attestat" || item.kind === "transcript")
    .map((item) => `${item.label}=${item.kind}`);
  assert.deepEqual(school("CN"), ["Аттестат=attestat", "Диплом=attestat", "Транскрипт=transcript"]);
  assert.deepEqual(school("MY"), ["Аттестат=attestat", "Диплом=attestat", "Транскрипт и справка с места учёбы=transcript"]);
  assert.deepEqual(school("IT"), ["Аттестат=attestat", "Диплом=attestat", "Транскрипт и справка с места учёбы=transcript"]);
  assert.deepEqual(school("CZ"), ["Аттестат=attestat", "Диплом=attestat", "Приложение с оценками (транскрипт)=transcript"]);
  assert.deepEqual(school("PL"), ["Аттестат с переводом на английский и заверением=attestat",
    "Диплом с переводом на английский и заверением=attestat"]);
  for (const old of ["Аттестат или транскрипт", "Аттестат или диплом", "Аттестат или диплом с приложением или транскриптом",
    "Аттестат или диплом с переводом на английский и заверением"]) {
    assert.equal(documentKindForLabel(old), "attestat", `the old item «${old}» is still known`);
  }
});

test("«Новый документ» offers the next missing recommendation letter as one choice (454)", async () => {
  const { documentKindOptions } = await import("../src/lib/document-slot-choice.ts");
  const letters = (present) => documentKindOptions("CN", present).country
    .filter((option) => option.kind === "recommendation_letter").map((option) => option.label);
  assert.deepEqual(letters([]), ["Рекомендательное письмо 1"]);
  assert.deepEqual(letters(["recommendation_letter"]), ["Рекомендательное письмо 2"]);
  assert.deepEqual(letters(["recommendation_letter", "recommendation_letter"]), []);
  const options = documentKindOptions("PL", []);
  assert.equal(new Set(options.country.map((option) => option.kind)).size, options.country.length, "each kind is one choice");
  assert.ok(!options.other.some((option) => option.kind === "recommendation_letter"), "offered among the country documents only");
});
