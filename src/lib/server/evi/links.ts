import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Locale } from "../../i18n-data.ts";
import type { EviLink, EviLinkRequest } from "../../portal/evi.ts";
import { studyCountryName } from "../../study-countries.ts";
import { readEviUniversityCatalog, type EviCatalog } from "./universities.ts";

/*
 * Следующий шаг под репликой Эви (владелец 31.12.2026: после разговора — естественный мостик к EVO). Модель только просит
 * ссылку; здесь остаётся то, что правда есть в каталоге, который видит этот ученик, и свой способ спросить EVO по уровню
 * доступа: у клиента с сопровождением — чат с куратором, без него — консультация. Подписи и адреса выбирает экран.
 */
export async function resolveEviLinks(
  requests: readonly EviLinkRequest[],
  context: Readonly<{ client: SupabaseClient; organizationId: string; accessTier: unknown; locale: Locale }>,
): Promise<EviLink[]> {
  let catalog: EviCatalog | null = null;
  if (requests.some((request) => request.kind !== "curator")) {
    try {
      catalog = await readEviUniversityCatalog(context.client, context.organizationId);
    } catch {
      catalog = null;
    }
  }

  const links: EviLink[] = [];
  for (const { kind, ref } of requests) {
    if (kind === "curator") {
      links.push(context.accessTier === "assisted" ? { kind: "curator" } : { kind: "consultation" });
    } else if (kind === "university") {
      const university = catalog?.universities.find((item) => item.id === ref);
      if (university) links.push({ kind, id: university.id, label: university.name });
    } else {
      const code = ref.toUpperCase();
      const label = studyCountryName(code, context.locale);
      if (label && catalog?.universities.some((item) => item.country === code)) links.push({ kind, code, label });
    }
  }
  return links;
}
