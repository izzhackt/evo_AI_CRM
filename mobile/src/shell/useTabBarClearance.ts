import { useOptionalPortalApi } from "@/api/PortalApi";
import { hasTabBar } from "@/shell/sections";

/**
 * Нижний запас контента под плавающую капсулу вкладок сверх безопасной зоны (Screen добавляет его к `max(низ, 16)`): высота капсулы
 * 70 за вычетом её опускания в зону «домой» (12) и зазор 16 над ней, с округлением вверх для экранов без полоски «домой».
 */
export const TAB_BAR_CLEARANCE = 80;

/** Нижний запас под панель: 0, когда у уровня панели нет (то же правило `hasTabBar`, что и у самой панели). */
export function useTabBarClearance(): number {
  const tier = useOptionalPortalApi()?.tier;
  return tier !== undefined && !hasTabBar(tier) ? 0 : TAB_BAR_CLEARANCE;
}
