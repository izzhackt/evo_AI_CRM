import "server-only";

import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth";
import { parseBrowseGeography, parseCountryPhotos, parseInstitutionGeography, parseStaffGeography, type BrowseGeography, type GeoPhoto, type StaffGeography } from "../catalog-geography.ts";
import { getSupabasePublicConfig } from "../supabase/config";
import { createSupabaseServerClient } from "../supabase/server";

/**
 * Право редактора географии и стоимости в интерфейсе (план 7.5): то же, что
 * «Управлять каталогом», `catalog.import.manage` вне просмотра роли. Это
 * только подсказка интерфейсу: решает каждый RPC 283.
 */
export function canManageCatalogGeography(actor: ActivePlatformActor): boolean {
  return !isStaffPreview(actor) && staffHasPermission(actor, "catalog.import.manage");
}
/** Подтверждение строк агентств: только системный Admin (контракт 3). */
export function canConfirmAgencyCosts(actor: ActivePlatformActor): boolean {
  return canManageCatalogGeography(actor) && actor.systemRole === "admin";
}

/** Вся география, стоимость и курсы организации; сбой или неверный ответ это ошибка чтения, а не пустой каталог. */
export async function readStaffCatalogGeography(actor: ActivePlatformActor): Promise<StaffGeography> {
  if (!canManageCatalogGeography(actor)) throw new Error("Geography unavailable");
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_catalog_geography_v1", { p_organization_id: actor.organizationId });
  const geography = !error && parseStaffGeography(data);
  if (!geography) throw new Error("Geography unavailable");
  return geography;
}

/**
 * География одной карточки вуза (миграция 364): то же право и тот же ответ, что у полной, но только этот вуз, его
 * стоимость и города его страны — карточка не получает стоимость всех вузов организации.
 */
export async function readStaffInstitutionGeography(actor: ActivePlatformActor, institutionId: string): Promise<StaffGeography> {
  if (!canManageCatalogGeography(actor)) throw new Error("Geography unavailable");
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_catalog_institution_geography_v1", {
    p_organization_id: actor.organizationId, p_institution_id: institutionId,
  });
  const geography = !error && parseInstitutionGeography(data, institutionId);
  if (!geography) throw new Error("Geography unavailable");
  return geography;
}

/**
 * Опубликованные города и связи вузов с городами для страниц просмотра «Университеты → страны» (миграция 354): право
 * `catalog.read`, как у каталога; черновых городов и полей редактора нет. Сбой или неверный ответ это ошибка чтения.
 */
export async function readStaffCatalogGeographyBrowse(actor: ActivePlatformActor): Promise<BrowseGeography> {
  if (!staffHasPermission(actor, "catalog.read")) throw new Error("Geography unavailable");
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_catalog_geography_read_v1", { p_organization_id: actor.organizationId });
  const geography = !error && parseBrowseGeography(data, actor.organizationId);
  if (!geography) throw new Error("Geography unavailable");
  return geography;
}

/** Фото стран единого списка (миграция 492), те же, что в портале: право `catalog.read`. Сбой — ошибка, страница покажет страны без фото. */
export async function readStaffCountryPhotos(actor: ActivePlatformActor): Promise<ReadonlyMap<string, GeoPhoto>> {
  if (!staffHasPermission(actor, "catalog.read")) throw new Error("Country photos unavailable");
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_catalog_country_photos_v1", { p_organization_id: actor.organizationId });
  const photos = !error && parseCountryPhotos(data, actor.organizationId);
  if (!photos) throw new Error("Country photos unavailable");
  return photos;
}

/** Начало публичного адреса фото стран и городов в бакете `portal-university-photos` (контракт 2.5), с «/» в конце. */
export function geographyPhotoBase(): string | null {
  try {
    return `${getSupabasePublicConfig().url}/storage/v1/object/public/portal-university-photos/`;
  } catch {
    return null;
  }
}
