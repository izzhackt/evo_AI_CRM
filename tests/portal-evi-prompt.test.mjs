import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EVI_LIMITS, parseEviReply } from "../src/lib/portal/evi.ts";
import { EVI_MODEL, EVI_OPENING, eviCatalogDossier, eviOpening, eviReplySchema, eviSystemPrompt } from "../src/lib/server/evi/prompt.ts";
import { AUDIENCE_KNOWLEDGE } from "../src/lib/server/evi/knowledge/audience.ts";
import { EVO_KNOWLEDGE } from "../src/lib/server/evi/knowledge/evo.ts";
import { getPortalStrings } from "../src/lib/portal/i18n.ts";
import { STUDY_COUNTRY_CODES, studyCountryName } from "../src/lib/study-countries.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Опубликованные карточки «Профессий» — те же тела, что кладёт миграция 359.
const CARDS = [...read("supabase/migrations/359_platform_profession_cards_v1_1.sql").matchAll(/'(\{"id":.*?\})'/gu)]
  .map((match) => JSON.parse(match[1].replaceAll("''", "'")))
  .map((body) => ({ cardId: body.id, cardKey: body.id, version: "1.1.0", body }));
const KEYS = CARDS.map((card) => card.cardKey);
const PROMPT = eviSystemPrompt(CARDS, "ru");

test("Эви runs on Claude Sonnet 5.5 and sees every catalogue card, sorted, with its dossier", () => {
  assert.equal(EVI_MODEL, "claude-sonnet-5-5");
  assert.equal(CARDS.length, 24);
  const dossier = eviCatalogDossier(CARDS);
  const headers = [...dossier.matchAll(/^### ([a-z-]+) — /gmu)].map((match) => match[1]);
  assert.deepEqual(headers, [...KEYS].sort(), "one block per card, by key");
  for (const field of ["Суть", "Интересы (ORVIS)", "Школьные предметы", "Обстановка", "Навыки", "Чем нравится", "Что трудно", "Учиться на"]) {
    assert.equal(dossier.split(`\n${field}: `).length - 1, 24, field);
  }
  assert.doesNotMatch(dossier, /scale\.|undefined/u, "scale names come from the cabinet dictionary");
  // Шкалы названы словами результата теста — этими словами ученик видит свой результат.
  for (const label of ["Практическая работа", "Динамичная работа", "Изучение и знания"]) assert.ok(dossier.includes(label), label);
  assert.doesNotMatch(dossier, /Производство|Приключения|Эрудиция/u);
  // Порядок карточек из базы не меняет текст: промт кешируется побайтно.
  assert.equal(eviSystemPrompt([...CARDS].reverse(), "ru"), PROMPT);
});

test("the prompt is filled in completely, in the portal's language, with the limits the reply parser enforces", () => {
  const ky = eviSystemPrompt(CARDS, "ky");
  for (const [locale, prompt] of [["ru", PROMPT], ["ky", ky]]) {
    assert.doesNotMatch(prompt, /\{\{[A-Z_]*\}\}/u, "every placeholder is filled");
    // Раздел вузов и кнопки приветствия — как в портале этого языка.
    const strings = getPortalStrings("professions", locale);
    for (const value of [strings.studyInEvoHeading, strings["evi.starterUnsure"], strings["evi.starterIdea"], strings["evi.starterStudy"]]) {
      assert.ok(prompt.includes(value), `${locale}: ${value}`);
    }
  }
  // Эви отвечает на языке ученика: кыргызские названия профессий есть в досье при любом языке Портала.
  for (const prompt of [PROMPT, ky]) assert.equal(prompt.split("\nПо-кыргызски: ").length - 1, 24);
  // Пределы в промте — те же, что проверяет разбор ответа.
  const { maxAssistantChars, maxOptions, maxOptionChars, maxWhyChars, maxLinks, maxTurns } = EVI_LIMITS;
  for (const limit of [`1–${maxAssistantChars}`, `2–${maxOptions}`, `до ${maxOptionChars}`, `1–${maxWhyChars}`, `До ${maxLinks} `, `до ${maxTurns} `]) {
    assert.ok(PROMPT.includes(limit), limit);
  }
  assert.ok(PROMPT.length < 60_000, `prompt is ${PROMPT.length} characters`);
});

test("what Эви knows about EVO is in the prompt: the product's countries, the narrow guarantee, no prices", () => {
  assert.ok(PROMPT.includes(EVO_KNOWLEDGE) && PROMPT.includes(AUDIENCE_KNOWLEDGE));
  // Страны — из общего списка продукта: ни одна не пропущена, лишнего (Кипра) нет.
  const countries = EVO_KNOWLEDGE.split("\n").find((line) => line.startsWith("- Страны:")) ?? "";
  for (const code of STUDY_COUNTRY_CODES) assert.ok(countries.includes(studyCountryName(code, "ru")), code);
  assert.doesNotMatch(EVO_KNOWLEDGE, /Кипр/u);
  // Правило владельца 28.12.2026: гарантия поступления только по Китаю, визу не гарантирует никто; обещаний и сумм нет.
  assert.match(EVO_KNOWLEDGE, /гаранти[^.\n]*Китаю/iu);
  assert.match(EVO_KNOWLEDGE, /виз[^.\n]*не гарантирует/iu);
  assert.doesNotMatch(EVO_KNOWLEDGE, /гарантируем|100 ?%|\$|USD|\d+ ?(тыс|000) ?сом/iu);
});

test("both reply samples in the prompt pass the same parser as the model's real replies", () => {
  const samples = PROMPT.split("\n").filter((line) => line.startsWith('{"message":')).map((line) => JSON.parse(line));
  assert.equal(samples.length, 2);
  const [talk, result] = samples.map((sample) => parseEviReply(sample, new Set(KEYS)));
  assert.ok(talk && result);
  assert.equal(talk.picks, null);
  assert.equal(result.picks?.length, 3);
  assert.deepEqual([talk.links, result.links], [[], []]);
  // Образцы проходят и схему ответа: ровно её поля, ключи карточек — из каталога.
  const schema = eviReplySchema(KEYS);
  for (const sample of samples) assert.deepEqual(Object.keys(sample).sort(), [...schema.required].sort());
});

test("the areas of the result cover the catalogue exactly once, and the prompt never asks to show the reasoning", () => {
  // Просьба вывести рассуждение в ответ — повод для отказа модели (reasoning_extraction): её в промте нет.
  assert.doesNotMatch(PROMPT, /(напиши|покажи|выведи)\s+(своё\s+)?рассуждени/iu);
  const areas = /Области: ([^\n]+?)\./u.exec(PROMPT)?.[1] ?? "";
  for (const key of KEYS) assert.equal(areas.split(new RegExp(`(?<![a-z-])${key}(?![a-z-])`, "u")).length - 1, 1, key);
});

test("the prompt names every field of the reply, and a crisis keeps its rule: the emergency number", () => {
  for (const field of eviReplySchema(KEYS).required) assert.ok(PROMPT.includes(`"${field}"`), field);
  assert.match(PROMPT, /скорую 103\b/u);
});

test("the reply schema matches the parser: six required fields, closed objects, card keys from the catalogue", () => {
  const schema = eviReplySchema(KEYS);
  assert.deepEqual([...schema.required], ["message", "mood", "options", "multi", "results", "links"]);
  const objects = [schema, schema.properties.results.anyOf[0].items, schema.properties.links.items];
  for (const object of objects) assert.equal(object.additionalProperties, false);
  assert.deepEqual([...schema.properties.results.anyOf[0].items.properties.cardKey.enum], [...KEYS].sort());
  assert.deepEqual([...schema.properties.links.items.properties.kind.enum], ["university", "country", "curator"]);
  // Ограничения длины и количества схема не выражает (structured outputs их не поддерживают) — их держит parseEviReply.
  assert.doesNotMatch(JSON.stringify(schema), /minLength|maxLength|minimum|maximum|minItems|maxItems/u);
});

test("a student who passed the interest test: Эви gets the result in words, in the cabinet note, without scores", () => {
  assert.equal(eviOpening(null), EVI_OPENING, "no test — only the cabinet note");
  const profile = {
    means: { creativity: 4.6, altruism: 4.3, erudition: 3.8, analysis: 3.1, organization: 2.9, leadership: 2.6, production: 2.0, adventure: 1.8 },
    topScales: ["creativity", "altruism"],
  };
  const note = eviOpening(profile);
  assert.ok(note.startsWith(`${EVI_OPENING}\n`));
  assert.match(note, /ведущие — Творчество, Помощь людям; дальше от сильных к слабым — Изучение и знания, Анализ, Организация, Лидерство; самые слабые — Практическая работа, Динамичная работа\./u);
  assert.doesNotMatch(note, /\d/u, "no scores reach the model");
  // Тест не отметил ведущих — ведущие по порядку; шкалы без ответа не выдумываются.
  assert.match(eviOpening({ means: { analysis: 4, production: 3.5, leadership: 2 }, topScales: [] }), /ведущие — Анализ, Практическая работа; самые слабые — Лидерство\./u);
  assert.equal(eviOpening({ means: {}, topScales: [] }), EVI_OPENING);
  // Ведущие у теста — шкалы с наибольшим средним; три и больше — профиль ровный, опоры нет.
  const flat = eviOpening({ means: { analysis: 3, creativity: 3, altruism: 3, leadership: 2 }, topScales: ["altruism", "analysis", "creativity"] });
  assert.match(flat, /явных ведущих интересов тест не выделил\.$/u);
  assert.doesNotMatch(flat, /ведущие — /u);
  // Системный промт одинаков для всех: результат теста живёт только в заметке.
  assert.doesNotMatch(PROMPT, /ведущие — /u);
});
