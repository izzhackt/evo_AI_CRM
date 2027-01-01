import "server-only";

import { AI_AGENT_RUNTIME_RPC } from "../../ai-agents/contract.ts";
import { callRpc, resolveDeps, type AiAgentsRuntimeDeps } from "./deps.ts";
import { readOrganizationId } from "./env.ts";
import {
  addOutcome,
  drainQueue,
  eventTriggerRef,
  readTargets,
  startEventRun,
  type AiAgentEvent,
  type Counts,
  type EventContext,
} from "./event-queue.ts";

export { eventDedupeKey, type AiAgentEvent } from "./event-queue.ts";

/*
 * Контракт §C.4. Хуки приёма заявки сайта и входящего WhatsApp зовут
 * `scheduleAiAgentEvent` и никогда не ждут: `dispatchAiAgentEvent` не бросает и
 * сама глотает любую ошибку. Работает только для включённых и синхронизированных
 * агентов с нужным триггером (решает БД: `dispatch_targets_v1`), только при
 * заданном ключе Claude API. Запуски по входящему WhatsApp и по заявке сайта, кроме того, стоят за дневным лимитом расхода агента
 * ($10 по умолчанию, сутки по Бишкеку; `daily-cap.ts`): исчерпан — запуск не стартует, а в «Запусках» агента
 * появляется строка с причиной `daily_budget_reached`. Если лимит держит только резерв под запуск по WhatsApp в
 * работе (`daily_budget_reserved`), приём сначала закрывает по сессиям открытые запуски агента — тот, что уже кончился
 * в Claude, отдаёт настоящий расход и снимает резерв, — и проверяет лимит ещё раз (как с `run_in_progress` ниже).
 * Лимит один на агента и сутки, общий для обоих видов событий.
 *
 * Очередь (миграция `platform_ai_agent_event_queue`). У агента открыт только один запуск по событию: инструменты MCP не различают запуски одного
 * агента, и только так каждый видит лишь свой чат или лид. Событие с id сначала кладётся в очередь
 * (`ai_agent_runtime_event_defer_v1`), затем берётся по одному на свободного агента (`…_event_claim_v1`): занят, лимит
 * исчерпан или то же пятиминутное окно — строка ждёт следующего события или прохода сверки (раз в ~5 минут) и не
 * пропадает. Догрузка без id чата раскладывает неотвеченные чаты по очереди (`…_event_sweep_v1`) вместо запуска «обойди всё».
 *
 * Тестовый лид (миграция 385, пометка «Тестовый лид» на карточке) агентов не будит: перед выбором целей спрашиваем базу
 * (`ai_agent_runtime_event_lead_is_test_v1`: лид заявки по id запроса, лид чата по id беседы); тестовый — событие не
 * запускается и пишет одну строку журнала с `test_lead`. Сбой вопроса события не останавливает (журнал `dispatch_test_check`).
 */

/**
 * Принимает событие и запускает то, что можно. Не бросает. Итог — одна JSON-строка со счётчиками (без заявок, номеров
 * и текстов). Событие с id кладётся в очередь и берётся из неё (может стартовать не сразу); догрузка WhatsApp без id чата
 * раскладывает в очередь неотвеченные чаты.
 */
export async function dispatchAiAgentEvent(
  event: AiAgentEvent,
  overrides?: Partial<AiAgentsRuntimeDeps>,
): Promise<Readonly<{ started: number }>> {
  const counts: Counts = { targets: 0, started: 0, skipped: 0, failed: 0, capped: 0, queued: 0 };
  const deps = resolveDeps(overrides);
  try {
    const anthropic = deps.anthropic();
    const organizationId = readOrganizationId(deps.env());
    if (!anthropic || !organizationId) return { started: 0 };

    const client = await deps.serviceClient();
    // Тестовый лид (миграция 385) агентов не будит: ни заявка сайта, ни чат WhatsApp с таким лидом не запускают событие.
    // Не удалось спросить — событие идёт как раньше: пропавшая настоящая заявка хуже лишнего пробного запуска.
    const testCheck = await callRpc(client, AI_AGENT_RUNTIME_RPC.eventLeadIsTest, {
      p_organization_id: organizationId,
      p_trigger_kind: event.kind,
      p_ref: event.ref,
    });
    if (testCheck.ok && testCheck.data === true) {
      deps.log({ op: "dispatch", status: "ok", event: event.kind, targets: 0, started: 0, skipped: 0, failed: 0, capped: 0, test_lead: true });
      return { started: 0 };
    }
    if (!testCheck.ok) deps.log({ op: "dispatch_test_check", status: "error", event: event.kind, code: testCheck.code });
    const context: EventContext = { anthropic, client, organizationId, deps };
    const targets = await readTargets(context, event.kind);
    counts.targets = targets.size;
    if (targets.size > 0) {
      const ref = eventTriggerRef(event);
      let drain = true;
      if (ref !== null) {
        for (const target of targets.values()) {
          const deferred = await callRpc(client, AI_AGENT_RUNTIME_RPC.eventDefer, {
            p_organization_id: organizationId, p_key: target.key, p_trigger_kind: event.kind, p_ref: ref,
          });
          if (deferred.ok) { counts.queued += 1; continue; }
          // Не записалось в очередь — пробуем запустить сразу: пропавшее сообщение хуже пропущенной очереди.
          deps.log({ op: "dispatch_defer", status: "error", agent: target.key, event: event.kind, code: deferred.code });
          addOutcome(counts, await startEventRun(context, target, { kind: event.kind, ref }));
        }
        drain = counts.queued > 0;
      } else if (event.kind === "whatsapp_inbound") {
        const swept = await callRpc(client, AI_AGENT_RUNTIME_RPC.eventSweep, { p_organization_id: organizationId });
        if (!swept.ok) {
          counts.failed += 1;
          deps.log({ op: "dispatch_sweep", status: "error", event: event.kind, code: swept.code });
        }
        drain = swept.ok;
      } else {
        // Заявка без id: приём всегда передаёт id, а запуск без него не знал бы, какую заявку читать.
        counts.skipped += 1;
        drain = false;
      }
      if (drain && (await drainQueue(context, counts, new Map([[event.kind, targets]]))) === "failed") counts.failed += 1;
    }
  } catch {
    counts.failed += 1;
  }
  try {
    deps.log({
      op: "dispatch", status: counts.failed > 0 ? "error" : "ok", event: event.kind, targets: counts.targets,
      started: counts.started, skipped: counts.skipped, failed: counts.failed, capped: counts.capped, queued: counts.queued,
    });
  } catch {
    // журнал не должен ломать приём
  }
  return { started: counts.started };
}

/**
 * Вызывается хуком приёма ПОСЛЕ ответа: `after()` из `next/server`, а вне запроса
 * (тесты, скрипты) — обычный фон без ожидания. Не бросает и не блокирует.
 */
export function scheduleAiAgentEvent(event: AiAgentEvent): void {
  const task = async (): Promise<void> => {
    try {
      await dispatchAiAgentEvent(event);
    } catch {
      // dispatchAiAgentEvent и так не бросает
    }
  };
  try {
    // Динамический импорт: модули приёма грузятся и вне Next (тесты Node не знают «next/server» без расширения).
    import("next/server").then(
      (module) => {
        try {
          module.after(task);
        } catch {
          void task();
        }
      },
      () => { void task(); },
    ).catch(() => undefined);
  } catch {
    void task();
  }
}
