// Выдуманный каталог вузов для проверок Эви: те же формы ответов, что у RPC каталога (миграции 195 и 283). Названия,
// цены и ссылки придуманы.

export const CN_ID = "11111111-1111-4111-8111-111111111111";
export const MY_ID = "22222222-2222-4222-8222-222222222222";
export const MY_ARTS_ID = "33333333-3333-4333-8333-333333333333";

const name = (ru, ky = ru) => ({ ru, ky });
const photo = (scope, slug) => ({
  path: `geography/${scope}/${slug}-459341790afb.jpg`, width: 2000, height: 1333, author: "Demo", authorUrl: "https://www.pexels.com/@demo",
  sourceName: "Pexels", sourceUrl: "https://www.pexels.com/photo/demo-123/", license: "Pexels License", licenseUrl: "https://www.pexels.com/license/",
});
const fact = { ru: "Выдуманный факт о городе.", ky: "Ойлоп табылган факт.", sourceUrl: "https://example.org/fact", verifiedOn: "2026-10-16" };
const city = (key, country, universityCount, ru, ky) => ({ key, country, name: name(ru, ky), photo: photo("cities", `${country.toLowerCase()}-${key}`), summary: name(`${ru}: коротко.`), fact, universityCount });

const program = (id, title, level, language, duration = "4 года") => ({ id, title, level, duration, language, summary: "Коротко о программе.", sourceUrl: "https://example.org/program", intakes: [] });

export const PAGES = {
  [CN_ID]: {
    name: "Demo Shanghai University", country: "CN", city: "Шанхай", overview: "Выдуманный вуз в Шанхае.", websiteUrl: "https://example.org/",
    sourceUrl: "https://example.org/source", verifiedOn: "2026-10-01", notes: "Внутренняя заметка: из рабочей таблицы.", photoKey: null,
    programs: [
      program("cs", "Computer Science and Technology", "bachelor", "Английский"),
      program("se", "Software Engineering", "bachelor", "Китайский"),
      program("ba", "Business Administration", "master", "Английский", "2 года"),
    ],
  },
  [MY_ID]: {
    name: "Demo Kuala Lumpur University", country: "MY", city: "Куала-Лумпур", overview: "Выдуманный вуз в Малайзии.", websiteUrl: "https://example.org/",
    sourceUrl: "https://example.org/source", verifiedOn: "2026-10-02", notes: "", photoKey: null,
    programs: [program("it", "Information Technology", "bachelor", null, "3 года, очно"), program("fnd", "Foundation in Computing", "foundation", null, "1 год")],
  },
  [MY_ARTS_ID]: {
    name: "Demo Arts College", country: "MY", city: "Куала-Лумпур", overview: "Выдуманный колледж искусств.", websiteUrl: "https://example.org/",
    sourceUrl: "https://example.org/source", verifiedOn: "2026-10-02", notes: "", photoKey: null,
    programs: [program("gd", "Graphic Design", "diploma", "Английский", "2 года")],
  },
};

const indexUniversity = (id, country, cityKey) => ({
  id, name: PAGES[id].name, country, cityKey, cityLabel: null, levels: ["bachelor"], photoKey: null, intakes: [], hasCosts: id === MY_ID,
});

export const INDEX = {
  notModified: false,
  version: "g1.demo",
  countries: [["CN", "Китай", "Кытай", 1, 1], ["MY", "Малайзия", "Малайзия", 2, 1]].map(([code, ru, ky, universityCount, cityCount]) => ({
    code, name: name(ru, ky), photo: photo("countries", code.toLowerCase()), summary: name("Текст страны."), universityCount, cityCount,
  })),
  cities: [city("shanghai", "CN", 1, "Шанхай", "Шанхай"), city("kuala-lumpur", "MY", 2, "Куала-Лумпур", "Куала-Лумпур")],
  universities: [indexUniversity(CN_ID, "CN", "shanghai"), indexUniversity(MY_ID, "MY", "kuala-lumpur"), indexUniversity(MY_ARTS_ID, "MY", "kuala-lumpur")],
};

const costRow = (overrides) => ({
  id: "44444444-0000-4000-8000-000000000001", kind: "tuition", period: "year", studyLevel: "bachelor", programId: null, teachingLanguage: "en",
  currency: "MYR", exponent: 2, amountMinMinor: 2500000, amountMaxMinor: 3000000, usdApproxMin: 6100, usdApproxMax: 7300, academicYear: "2026",
  note: name("Без налога.", "Салыксыз."), source: { kind: "official", url: "https://example.org/fees" }, verifiedOn: "2026-10-14", ...overrides,
});

export const DETAIL = (id) => ({
  university: { id, version: 1, publishedAt: "2026-09-20T10:00:00+00:00", content: PAGES[id] },
  country: { code: PAGES[id].country, name: name(PAGES[id].country === "CN" ? "Китай" : "Малайзия") },
  city: null,
  favored: true,
  openConsultation: {
    requestId: "66666666-6666-4666-8666-666666666666", status: "requested", institutionId: id, institutionName: "Личное: вуз из запроса",
    note: "личное: вопрос ученика куратору", requestedAt: "2026-10-18T09:00:00+00:00", handledAt: null,
  },
  preparations: { studentCaseId: "77777777-7777-4777-8777-777777777777", items: [] },
  costs: id === MY_ID ? { rows: [costRow({}), costRow({ id: "44444444-0000-4000-8000-000000000002", kind: "accommodation", period: "month", studyLevel: null, teachingLanguage: null, amountMinMinor: 60000, amountMaxMinor: null, usdApproxMin: 146, usdApproxMax: null, note: null })], fxRates: [{ currency: "MYR", unitsPerUsd: 4.1, asOf: "2026-10-15", sourceName: "Выдуманный банк" }] } : null,
});

/** Клиент базы с этими ответами; `calls` — какие RPC вызывались. Чужие RPC отдают ошибку. */
export function fakeCatalogClient(extra = {}) {
  const calls = [];
  const answers = {
    student_university_index_v1: () => INDEX,
    student_university_catalog_by_ids_v1: ({ p_institution_ids }) => ({
      items: p_institution_ids.map((id) => ({ id, version: 1, publishedAt: "2026-09-20T10:00:00+00:00", content: PAGES[id] })), nextOffset: null,
    }),
    student_university_detail_v1: ({ p_institution_id }) => DETAIL(p_institution_id),
    ...extra,
  };
  return {
    calls,
    schema(schema) {
      return {
        async rpc(rpcName, args) {
          calls.push(`${schema}.${rpcName}`);
          const answer = answers[rpcName];
          return answer ? { data: answer(args), error: null } : { data: null, error: { code: "XX000" } };
        },
      };
    },
  };
}
