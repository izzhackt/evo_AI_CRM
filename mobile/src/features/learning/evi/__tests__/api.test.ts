import { createEviApi, parseEviActionResult, parseEviAvailability, type EviFetch } from "@/features/learning/evi/api";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const HISTORY = [
  { role: "assistant" as const, content: "Привет!" },
  { role: "user" as const, content: "Пока не знаю, кем быть" },
];
const ANSWER = { ok: true, answer: { message: "Что любишь?", mood: "talk", options: ["Рисовать"], multi: false, results: null, links: [] } };

function harness(respond: (n: number) => Response | Promise<Response>, over: { getToken?: () => Promise<string | null>; refreshToken?: () => Promise<string | null> } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: EviFetch = async (url, init) => {
    calls.push({ url, init });
    return respond(calls.length);
  };
  const api = createEviApi({ baseUrl: "https://portal.example.test/", getToken: over.getToken ?? (async () => "tok-1"), refreshToken: over.refreshToken, fetch });
  return { api, calls };
}

describe("POST /api/portal/mobile/evi: запрос", () => {
  it("шлёт Bearer, историю и язык; другого адреса и других полей нет", async () => {
    const { api, calls } = harness(() => json(200, ANSWER));
    const result = await api.ask(HISTORY, "ky");
    expect(result).toEqual(ANSWER);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://portal.example.test/api/portal/mobile/evi");
    expect(calls[0]?.init.method).toBe("POST");
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe("Bearer tok-1");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ history: HISTORY, locale: "ky" });
  });

  it("нет токена: сети не касается, исход «error»", async () => {
    const { api, calls } = harness(() => json(200, ANSWER), { getToken: async () => null });
    await expect(api.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason: "error" });
    expect(calls).toHaveLength(0);
  });

  it("401: сессия обновляется один раз и запрос повторяется с новым токеном; второй 401 - «error»", async () => {
    const refresh = jest.fn(async () => "tok-2");
    const first = harness((n) => (n === 1 ? json(401, { error: "unauthorized" }) : json(200, ANSWER)), { refreshToken: refresh });
    await expect(first.api.ask(HISTORY, "ru")).resolves.toEqual(ANSWER);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect((first.calls[1]?.init.headers as Record<string, string>).Authorization).toBe("Bearer tok-2");
    const second = harness(() => json(401, {}), { refreshToken: async () => "tok-2" });
    await expect(second.api.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason: "error" });
    expect(second.calls).toHaveLength(2);
    const noRefresh = harness(() => json(401, {}), { refreshToken: async () => null });
    await expect(noRefresh.api.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason: "error" });
    expect(noRefresh.calls).toHaveLength(1);
  });
});

describe("исходы", () => {
  it.each([
    [403, "unavailable"],
    [429, "busy"],
    [400, "invalid"],
    [503, "error"],
    [500, "error"],
  ] as const)("HTTP %s -> %s", async (status, reason) => {
    const { api } = harness(() => json(status, { error: "x" }));
    await expect(api.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason });
  });

  it("исходы разговора приходят как есть: consent, busy, limit...", async () => {
    for (const reason of ["consent", "unavailable", "limit", "busy", "invalid", "error"] as const) {
      const { api } = harness(() => json(200, { ok: false, reason }));
      await expect(api.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason });
    }
  });

  it("суточный лимит: busy с отметкой «до завтра» доходит до экрана", async () => {
    const { api } = harness(() => json(200, { ok: false, reason: "busy", untilTomorrow: true }));
    await expect(api.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason: "busy", untilTomorrow: true });
  });

  it("обрыв сети и не-JSON: «error», без исключения", async () => {
    const offline = createEviApi({ baseUrl: "https://portal.example.test", getToken: async () => "t", fetch: async () => { throw new TypeError("network"); } });
    await expect(offline.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason: "error" });
    const html = harness(() => new Response("<html>", { status: 200 }));
    await expect(html.api.ask(HISTORY, "ru")).resolves.toEqual({ ok: false, reason: "error" });
  });
});

describe("разбор ответа", () => {
  it("итог с тремя профессиями разбирается; лишние поля сервера (номер вопроса прежней версии) пропускаются", () => {
    const results = [1, 2, 3].map((n) => ({ cardId: `id-${n}`, cardKey: `key-${n}`, title: `Профессия ${n}`, summary: n === 2 ? null : "Чем занимается", why: "Подходит." }));
    const parsed = parseEviActionResult({ ok: true, answer: { message: "Придумал!", mood: "eureka", options: [], multi: false, results, progress: { step: 3, total: 10 } } });
    expect(parsed).toEqual({ ok: true, answer: { message: "Придумал!", mood: "eureka", options: [], multi: false, results, links: [] } });
  });

  it("ссылки под репликой: понятные остаются, незнакомый вид и кривая запись пропускаются, ответ не ломается", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const links = [
      { kind: "university", id, label: "Demo University" },
      { kind: "university", id: "not-an-id", label: "x" },
      { kind: "country", code: "CN", label: "Китай" },
      { kind: "country", code: "china", label: "Китай" },
      { kind: "curator", extra: 1 },
      { kind: "consultation" },
      { kind: "teleport" },
      null,
    ];
    const parsed = parseEviActionResult({ ok: true, answer: { ...ANSWER.answer, links } });
    expect(parsed?.ok && parsed.answer.links).toEqual([
      { kind: "university", id, label: "Demo University" },
      { kind: "country", code: "CN", label: "Китай" },
      { kind: "curator" },
      { kind: "consultation" },
    ]);
    // Ответ без поля (старый сервер) — без ссылок.
    const old = parseEviActionResult({ ok: true, answer: { message: "Что любишь?", mood: "talk", options: [], multi: false, results: null } });
    expect(old?.ok && old.answer.links).toEqual([]);
  });

  it("чужая форма - не ответ, а «не получилось»", () => {
    expect(parseEviActionResult(null)).toBeNull();
    expect(parseEviActionResult({ ok: true })).toBeNull();
    expect(parseEviActionResult({ ok: false, reason: "teapot" })).toBeNull();
    expect(parseEviActionResult({ ok: true, answer: { ...ANSWER.answer, mood: "angry" } })).toBeNull();
    expect(parseEviActionResult({ ok: true, answer: { ...ANSWER.answer, message: "" } })).toBeNull();
    expect(parseEviActionResult({ ok: true, answer: { ...ANSWER.answer, options: [1] } })).toBeNull();
    expect(parseEviActionResult({ ok: true, answer: { ...ANSWER.answer, results: [{ cardId: "a" }] } })).toBeNull();
  });
});

describe("GET /api/portal/mobile/evi: есть ли у сервера ключ Эви", () => {
  it("шлёт один GET с Bearer без тела; `{ available }` приходит как есть", async () => {
    for (const available of [true, false]) {
      const { api, calls } = harness(() => json(200, { available }));
      await expect(api.available?.()).resolves.toBe(available);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe("https://portal.example.test/api/portal/mobile/evi");
      expect(calls[0]?.init.method).toBe("GET");
      expect(calls[0]?.init.body).toBeUndefined();
      expect(calls[0]?.init.headers).toEqual({ Accept: "application/json", Authorization: "Bearer tok-1" });
    }
  });

  it("401: сессия обновляется один раз и запрос повторяется; второй 401 или нет нового токена - «не узнали»", async () => {
    const refresh = jest.fn(async () => "tok-2");
    const first = harness((n) => (n === 1 ? json(401, { error: "unauthorized" }) : json(200, { available: true })), { refreshToken: refresh });
    await expect(first.api.available?.()).resolves.toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect((first.calls[1]?.init.headers as Record<string, string>).Authorization).toBe("Bearer tok-2");
    const second = harness(() => json(401, {}), { refreshToken: async () => "tok-2" });
    await expect(second.api.available?.()).resolves.toBeNull();
    expect(second.calls).toHaveLength(2);
    const noToken = harness(() => json(200, { available: true }), { getToken: async () => null });
    await expect(noToken.api.available?.()).resolves.toBeNull();
    expect(noToken.calls).toHaveLength(0);
    const noRefresh = harness(() => json(401, {}), { refreshToken: async () => null });
    await expect(noRefresh.api.available?.()).resolves.toBeNull();
    expect(noRefresh.calls).toHaveLength(1);
  });

  it("всё, что не `{ available: boolean }` с кодом 200 - «не узнали» (null), без исключения: старый сервер, чужой ответ, сбой", async () => {
    for (const status of [400, 403, 404, 405, 429, 500, 503]) {
      await expect(harness(() => json(status, { available: true })).api.available?.()).resolves.toBeNull();
    }
    for (const body of [{}, { available: "yes" }, { available: 1 }, { available: null }, [], "true", null]) {
      await expect(harness(() => json(200, body)).api.available?.()).resolves.toBeNull();
    }
    await expect(harness(() => new Response("<html>", { status: 200 })).api.available?.()).resolves.toBeNull();
    const offline = createEviApi({ baseUrl: "https://portal.example.test", getToken: async () => "t", fetch: async () => { throw new TypeError("network"); } });
    await expect(offline.available?.()).resolves.toBeNull();
  });

  it("разбор: ровно булево поле `available`, лишние поля не мешают, остальное - null", () => {
    expect(parseEviAvailability({ available: true })).toBe(true);
    expect(parseEviAvailability({ available: false, extra: 1 })).toBe(false);
    for (const value of [null, undefined, 1, "x", [], {}, { available: "true" }, { available: 0 }]) expect(parseEviAvailability(value)).toBeNull();
  });
});
