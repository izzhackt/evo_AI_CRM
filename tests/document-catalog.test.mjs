import assert from "node:assert/strict";
import test from "node:test";

import {
  COUNTRY_DOCUMENT_CHECKLISTS, DOCUMENT_GROUPS, DOCUMENT_KIND_CATALOG, countryDocumentChecklist, documentChecklistKey, documentGroupForLabel,
  documentGroupLabel, documentKindForLabel, documentKindHint, documentKindOf, isDocumentKindCode,
} from "../src/lib/portal/document-catalog.ts";
import { DOCUMENT_KINDS, IMPORT_UNSORTED_GROUP_LABEL, CLASSIFIED_GROUP_LABEL } from "../src/lib/document-classification.ts";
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
  assert.equal(documentGroupLabel("student_documents"), CLASSIFIED_GROUP_LABEL);
  assert.equal(documentGroupLabel("import_unsorted"), IMPORT_UNSORTED_GROUP_LABEL);
  assert.equal(DOCUMENT_GROUPS.find((group) => group.code === "import_unsorted").selectable, false);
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
  assert.deepEqual([["CN", 14], [" my ", 4], ["IT", 9], ["cz", 3], ["PL", 5]].map(([key]) => countryDocumentChecklist(key).length), [14, 4, 9, 3, 5]);
  for (const key of ["EUROPE", "DE", "AE", "TR", "", null, undefined]) assert.deepEqual(countryDocumentChecklist(key), []);
  for (const list of Object.values(COUNTRY_DOCUMENT_CHECKLISTS)) {
    assert.equal(new Set(list.map((item) => item.kind)).size, list.length, "one item per kind in a list");
    for (const item of list) assert.equal(documentKindForLabel(item.label), item.kind, `${item.label} names its own kind`);
  }
});

test("the Europe lists are the owner's packages: admission only, no visa and no apostille item", () => {
  const kinds = (key) => countryDocumentChecklist(key).map((item) => item.kind);
  assert.deepEqual(kinds("IT"), ["passport", "attestat", "certified_translation", "language_certificate", "motivation_letter",
    "recommendation_letter", "cv", "birth_certificate", "photo"]);
  assert.deepEqual(kinds("CZ"), ["passport", "attestat", "transcript"]);
  assert.deepEqual(kinds("PL"), ["passport", "attestat", "language_certificate", "university_contract", "university_payment_receipt"]);
  for (const key of ["IT", "CZ", "PL"]) {
    for (const item of countryDocumentChecklist(key)) {
      assert.equal(item.group, "required", `${key}: ${item.label}`);
      assert.doesNotMatch(item.label, /виз|апостиль/iu, `${key}: ${item.label}`);
    }
  }
  // The university's contract and receipt are not EVO's: «Договор» and «Чек об оплате» go to «Деньги» in the import review.
  assert.notEqual(documentKindForLabel("Договор с университетом"), "contract");
  assert.notEqual(documentKindForLabel("Чек об оплате контракта и application fee"), "payment_receipt");
});

test("an old item gets a kind only by its exact label or an explicit synonym", () => {
  assert.equal(documentKindForLabel("Загранпаспорт"), "passport");
  assert.equal(documentKindForLabel("  Паспорт "), "passport");
  assert.equal(documentKindForLabel("Банковская выписка"), "bank_statement");
  assert.equal(documentKindForLabel("Справка с места учёбы, если сейчас учитесь"), "study_certificate");
  assert.equal(documentKindForLabel("Сертификат по языку (IELTS, TOEFL), если есть"), "language_certificate");
  for (const label of ["паспорт", "Паспорт отца", "Рекомендательное письмо 2", "Scan 0001.pdf", "", "Другое…"]) {
    assert.equal(documentKindForLabel(label), null, label);
  }
  assert.equal(documentGroupForLabel(" Обязательные документы "), "required");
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
  renamed.checklists.CN[2].label = "Аттестат";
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
  drifted.kinds[0].group = "additional";
  drifted.checklists.MY[3].label = "Сертификат по языку";
  const problems = compareDocumentCatalogState(drifted, expected).join("\n");
  assert.match(problems, /виды: .*нет в базе: .*"code":"passport".*лишнее в базе: .*"group":"additional"/u);
  assert.match(problems, /список MY/u);
});
