/**
 * «Договор» из карточки лида: POST {leadId, values} → заполненный DOCX.
 * Шаблон отдаёт база (миграция 467) только сотруднику, которому виден этот лид; он лежит в закрытой папке «Базы знаний»
 * и в репозиторий не попадает. Данные паспорта и адрес из запроса никуда не записываются.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { KnowledgeBlob } from "../knowledge-library-contract.ts";
import { isStaffPreview, staffPresentationCan } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { teamChatUuid as uuid } from "../platform-team-chat.ts";
import { contractFileName, contractPlaceholders, parseContractValues } from "../v3/contract-fields.ts";
import { fillContractTemplate } from "./contract-docx.ts";
import { isStaffOrigin } from "./knowledge-library/same-origin.ts";

export const CONTRACT_TEMPLATE_MAX_BYTES = 5 * 1024 * 1024;
const BODY_MAX_BYTES = 8 * 1024;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const HEADERS = Object.freeze({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });

export type ContractFailure = "authentication_required" | "forbidden" | "invalid" | "template_missing" | "unavailable";
type Authorization =
  | Readonly<{ status: "authorized"; actor: ActivePlatformActor }>
  | Readonly<{ status: "anonymous" | "forbidden" | "unavailable"; actor: null }>;

export type ContractDependencies = Readonly<{
  authorize(): Promise<Authorization>;
  createUserClient(): Promise<SupabaseClient>;
  blobBytes(blob: KnowledgeBlob): Promise<Uint8Array>;
}>;

const defaultDependencies: ContractDependencies = {
  authorize: async () => {
    const { resolvePlatformActor } = await import("../platform-auth.ts");
    const result = await resolvePlatformActor();
    if (result.status === "anonymous") return { status: "anonymous", actor: null };
    if (result.status === "invalid") return { status: "unavailable", actor: null };
    return { status: "authorized", actor: result.actor };
  },
  createUserClient: async () => (await import("../supabase/server.ts")).createSupabaseServerClient(),
  blobBytes: async (blob) => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of (await import("./knowledge-library/storage.ts")).knowledgeBlobBytes(blob)) chunks.push(chunk);
    return Buffer.concat(chunks);
  },
};

const fail = (status: number, error: ContractFailure) => Response.json({ error }, { status, headers: HEADERS });

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (Buffer.byteLength(text) > BODY_MAX_BYTES) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function createContractHandler(dependencies: ContractDependencies = defaultDependencies) {
  return async function POST(request: Request): Promise<Response> {
    try {
      if (!isStaffOrigin(request)) return fail(403, "forbidden");
      const authorization = await dependencies.authorize();
      if (authorization.status === "anonymous") return fail(401, "authentication_required");
      if (authorization.status === "unavailable") return fail(503, "unavailable");
      if (authorization.status !== "authorized" || isStaffPreview(authorization.actor)
        || !staffPresentationCan(authorization.actor, "sales.read")) return fail(403, "forbidden");
      if (Number(request.headers.get("content-length") ?? "0") > BODY_MAX_BYTES) return fail(400, "invalid");
      const body = await readBody(request);
      const values = body && Object.keys(body).length === 2 ? parseContractValues(body.values) : null;
      if (!body || !values || !uuid(body.leadId)) return fail(400, "invalid");

      const client = await dependencies.createUserClient();
      const found = await client.schema("platform").rpc("contract_template_v1", {
        p_organization_id: authorization.actor.organizationId, p_lead_id: body.leadId,
      });
      if (found.error) return found.error.code === "42501" ? fail(403, "forbidden") : fail(503, "unavailable");
      if (!found.data) return fail(404, "template_missing");
      const { blob } = found.data as { blob: KnowledgeBlob };
      if (blob.byte_size > CONTRACT_TEMPLATE_MAX_BYTES) return fail(503, "unavailable");
      const docx = fillContractTemplate(await dependencies.blobBytes(blob), contractPlaceholders(values));
      return new Response(new Uint8Array(docx), {
        headers: {
          ...HEADERS, "Content-Type": DOCX, "Content-Length": String(docx.length),
          "Content-Disposition": `attachment; filename="contract.docx"; filename*=UTF-8''${encodeURIComponent(`${contractFileName(values)}.docx`)}`,
        },
      });
    } catch {
      return fail(503, "unavailable");
    }
  };
}
