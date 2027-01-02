/**
 * Единственная точка обмена с 1С. Сегодня способ один — файл, который бухгалтер загружает сам. Прямой обмен станет вторым
 * способом того же адаптера, когда будут известны конфигурация и доступ; пока он выключен и ни адресов, ни ключей у него нет.
 * Что уже ушло, помнит журнал в базе: повторная выгрузка не повторяет отправленное.
 */
import { onecFile } from "./file.ts";
import { parseOnecBatch, parseOnecRelease, parseOnecStatus, type OnecBatch, type OnecStatus } from "./model.ts";

export type OnecRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
export type OnecDelivery =
  | Readonly<{ status: "file"; filename: string; bytes: Uint8Array; count: number }>
  | Readonly<{ status: "disabled" }>;
export type OnecTransport = Readonly<{ kind: "file" | "direct"; deliver(batch: OnecBatch): Promise<OnecDelivery> }>;

export const onecFileTransport: OnecTransport = Object.freeze({
  kind: "file",
  deliver: async (batch) => ({ status: "file", ...onecFile(batch), count: batch.items.length }),
});
/** Прямой обмен с 1С: выключен до ответа бухгалтера, какая 1С и где она стоит. */
export const onecDirectTransport: OnecTransport = Object.freeze({ kind: "direct", deliver: async () => ({ status: "disabled" as const }) });

export type OnecResult<T> = Readonly<{ status: "ok"; value: T }> | Readonly<{ status: "empty" | "denied" | "invalid" | "unavailable" }>;

const refusal = (code: string | undefined): "denied" | "invalid" | "unavailable" =>
  code === "42501" || code === "25006" ? "denied" : code === "22023" ? "invalid" : "unavailable";

export function onecAdapter(rpc: OnecRpc, organizationId: string, transport: OnecTransport = onecFileTransport) {
  async function call<T>(name: string, args: Record<string, unknown>, parse: (raw: unknown) => T): Promise<OnecResult<T>> {
    try {
      const { data, error } = await rpc(name, { p_organization_id: organizationId, ...args });
      if (error) return { status: refusal(error.code) };
      return { status: "ok", value: parse(data) };
    } catch {
      return { status: "unavailable" };
    }
  }
  async function deliver(result: OnecResult<OnecBatch | null>): Promise<OnecResult<OnecDelivery>> {
    if (result.status !== "ok") return result;
    return result.value ? { status: "ok", value: await transport.deliver(result.value) } : { status: "empty" };
  }
  const batch = (raw: unknown) => parseOnecBatch(raw, organizationId);
  return Object.freeze({
    status: (): Promise<OnecResult<OnecStatus>> => call("onec_export_status_v1", {}, (raw) => parseOnecStatus(raw, organizationId)),
    /** Выгрузить всё новое и изменённое по `to`; `from` задаёт начало учёта только в первый раз. */
    export: async (from: string, to: string, requestId: string) =>
      deliver(await call("onec_export_run_v1", { p_from: from, p_to: to, p_request_id: requestId }, batch)),
    /** Тот же файл ещё раз. */
    download: async (batchId: string) => deliver(await call("onec_export_batch_v1", { p_batch_id: batchId }, batch)),
    /** «Это разное»: запись из списка проверки и то, на что она похожа, — не одно и то же; в следующем файле идут обе. */
    release: (held: string, other: string) => call("onec_export_release_v1", { p_held: held, p_other: other },
      (raw) => parseOnecRelease(raw, organizationId)),
  });
}
