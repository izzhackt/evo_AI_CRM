// Теги сделок воронки «Китай» из amoCRM (решение владельца 04.12.2026: контрагент — тегом на деле). Вставить в консоль
// вкладки amoCRM, где владелец уже вошёл (Chrome → Инструменты разработчика → Console). Ничего не меняет в amoCRM: только
// читает `/api/v4/leads/pipelines` и `/api/v4/leads` с куками этой вкладки.
//
// Что выгружается: на каждую сделку воронки ТОЛЬКО её id и имена тегов — без имён клиентов, контактов, сумм и полей.
// Файл `amo-cn-lead-tags.json` скачивается браузером; его место — `data/private/` (игнорируется Git), в репозиторий и
// чаты он не попадает. Дальше: `node scripts/amo-tags/plan-case-tags.mjs --help`.
//
// Воронка ищется по имени (`Китай` / `China` / `CN`); если их несколько или ни одной — скрипт называет найденные и
// просит указать id: `window.EVO_AMO_PIPELINE_ID = 1234567` перед запуском.
(async () => {
  const api = async (path) => {
    const response = await fetch(path, { credentials: "include", headers: { "X-Requested-With": "XMLHttpRequest" } });
    if (response.status === 204) return null;
    if (!response.ok) throw new Error(`amoCRM ответил ${response.status} на ${path}`);
    return response.json();
  };
  const pipelines = (await api("/api/v4/leads/pipelines"))?._embedded?.pipelines ?? [];
  const wanted = window.EVO_AMO_PIPELINE_ID ?? null;
  const found = wanted !== null
    ? pipelines.filter((pipeline) => pipeline.id === Number(wanted))
    : pipelines.filter((pipeline) => /(^|[^\p{L}])(китай|china|cn)([^\p{L}]|$)/iu.test(String(pipeline.name ?? "")));
  if (found.length !== 1) {
    console.table(pipelines.map((pipeline) => ({ id: pipeline.id, name: pipeline.name })));
    throw new Error(`Воронка Китая не найдена однозначно (${found.length}). Задайте window.EVO_AMO_PIPELINE_ID и запустите снова.`);
  }
  const pipeline = found[0];
  const leads = [];
  for (let page = 1; page <= 200; page += 1) {
    const body = await api(`/api/v4/leads?filter[pipeline_id][]=${pipeline.id}&limit=250&page=${page}`);
    const batch = body?._embedded?.leads ?? [];
    for (const lead of batch) {
      const tags = (lead?._embedded?.tags ?? []).map((tag) => String(tag?.name ?? "").trim()).filter(Boolean);
      leads.push({ id: Number(lead.id), statusId: Number(lead.status_id), tags });
    }
    if (batch.length < 250) break;
  }
  const counts = {};
  for (const lead of leads) for (const tag of lead.tags) counts[tag] = (counts[tag] ?? 0) + 1;
  const file = { source: "amocrm", pipelineId: pipeline.id, exportedAt: new Date().toISOString(), leads };
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
  link.download = "amo-cn-lead-tags.json";
  document.body.append(link);
  link.click();
  link.remove();
  console.log(`Сделок: ${leads.length}, с тегами: ${leads.filter((lead) => lead.tags.length > 0).length}`);
  console.table(Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([tag, n]) => ({ tag, n })));
})();
