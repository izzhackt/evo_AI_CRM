// «Где учиться в EVO» на карточке профессии: программы каталога с ценой за год, ближайшим набором и избранным вуза.
// Веб: ProfessionProgramsTable.tsx. На телефоне таблица стала списком карточек: у каждой строка-переход в карточку вуза (значок, название
// вуза и программы, шеврон), затем «Страна / Стоимость в год / Ближайший набор» на серой подложке. Нет цены или набора - «нет данных», не
// ноль; у строки без вуза в каталоге фактов нет совсем (все три были бы «нет данных»), остаётся пояснение-ориентир.
// Избранное как в вебе: кнопка с сердечком и словами «В избранное» / «В избранном», на всю ширину карточки, состояние для читалки,
// сбой строкой под кнопкой («Не удалось сохранить. Нажмите ещё раз.»), без окна-предупреждения. Кнопка есть у каждой строки с вузом
// и когда список избранного не прочитался (как у веба, где состояние приходит с карточкой): первое нажатие тогда перечитывает список.
// Новый вид (01.12.2026): белые карточки без рамки; факты и кнопка избранного - `ProgramParts.tsx`.
import { useQuery } from "@tanstack/react-query";
import type { ProfessionProgramRow } from "@web/lib/portal/profession-guide";
import type { ProfessionLinkedProgramRef } from "@web/lib/portal/professions";
import { Landmark } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { usePortalApi } from "@/api/PortalApi";
import { Chevron, HubCard, IconTile, font } from "@/features/hub/parts";
import { loadProfessionPrograms } from "@/features/learning/professions/api";
import { monthLabel, tuitionLabel } from "@/features/learning/professions/model";
import { BulletList } from "@/features/learning/professions/ProfessionsParts";
import { FavoriteButton, ProgramFacts, type ProgramFact } from "@/features/learning/professions/ProgramParts";
import { useFavoriteIds, useToggleFavorite, useUniversityIndex } from "@/features/universities/hooks";
import { open, universityRoute } from "@/features/universities/parts";
import { useLang } from "@/i18n/LangProvider";
import { CardSkeleton, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";
import { useAnnouncer } from "@/ui/useAnnouncer";

/** Избранное для строк «Где учиться»: тот же список и тот же переключатель, что у карточки вуза, но сбой - строкой, а не окном. */
type ProgramFavorites = Readonly<{
  /** Состояние вуза; `null` - список избранного не прочитан. */
  isFavored: (id: string) => boolean | null;
  toggle: (id: string, next: boolean) => void;
  /** Вуз, у которого последнее нажатие не удалось. */
  failedId: string | null;
}>;

function useProgramFavorites(): Readonly<{ favorites: ProgramFavorites; region: ReturnType<typeof useAnnouncer>["region"] }> {
  const { t } = useLang();
  const failureText = t("professions").favoriteError;
  const ids = useFavoriteIds();
  const { toggle, failedId, clearFailed } = useToggleFavorite();
  const [unreadFailedId, setUnreadFailedId] = useState<string | null>(null);
  const { announce, region } = useAnnouncer();
  const listRead = ids.data !== undefined;
  const failed = unreadFailedId ?? failedId;
  // Сбой читает и читалка (веб: `role="alert"`), один раз на сбой.
  const spoken = useRef<string | null>(null);
  useEffect(() => {
    if (failed !== null && failed !== spoken.current) announce(failureText, "assertive");
    spoken.current = failed;
  }, [failed, announce, failureText]);
  const press = useCallback(
    (id: string, next: boolean) => {
      setUnreadFailedId(null);
      clearFailed();
      if (listRead) {
        void toggle(id, next);
        return;
      }
      // Список избранного не прочитался: сначала читаем его заново, иначе запись затёрла бы остальные сердечки неполным списком.
      void ids.refetch().then((result) => {
        if (result.data === undefined) setUnreadFailedId(id);
        else void toggle(id, next);
      });
    },
    [listRead, toggle, ids, clearFailed],
  );
  const set = ids.data === undefined ? null : new Set(ids.data);
  return { favorites: { isFavored: (id) => (set === null ? null : set.has(id)), toggle: press, failedId: failed }, region };
}

export function ProfessionPrograms({ refs, directions }: { refs: readonly ProfessionLinkedProgramRef[]; directions: readonly string[] }) {
  const { m } = useLang();
  const { transport, userKey } = usePortalApi();
  const universities = useUniversityIndex();
  const now = useMemo(() => new Date(), []);
  const index = universities.index;
  const rows = useQuery({
    queryKey: ["portal", userKey, "profession-programs", index?.version ?? null, refs.map((ref) => `${ref.institution_photo_key}/${ref.program_hint}`)],
    queryFn: () => loadProfessionPrograms(transport, refs, index?.universities ?? [], now),
    enabled: index !== null,
    staleTime: 0,
  });
  if (refs.length === 0) return <Directions items={directions} />;
  // Каталог недоступен - направления остаются текстом, как на сайте.
  if (universities.isError || rows.status === "error") return <Directions items={directions} />;
  if (!rows.data) {
    return (
      <HubCard style={{ padding: 16 }}>
        <CardSkeleton label={m("state.loading")} lines={3} />
      </HubCard>
    );
  }
  return <ProgramList rows={rows.data} />;
}

/** Строки с избранным: список избранного читается, только когда есть что показать. */
function ProgramList({ rows }: { rows: readonly ProfessionProgramRow[] }) {
  const { favorites, region } = useProgramFavorites();
  return (
    <View style={{ gap: 12 }} testID="profession-programs">
      {rows.map((row) => (
        <ProgramCard key={`${row.ref.institution_photo_key}-${row.ref.program_hint}`} row={row} favorites={favorites} />
      ))}
      {region}
    </View>
  );
}

function Directions({ items }: { items: readonly string[] }) {
  return (
    <HubCard testID="profession-directions" style={{ padding: 16 }}>
      <BulletList items={items} />
    </HubCard>
  );
}

function ProgramCard({ row, favorites }: { row: ProfessionProgramRow; favorites: ProgramFavorites }) {
  const { lang, t } = useLang();
  const p = t("professions");
  const id = row.institutionId;
  // Состояние избранного - то же, что у карточки вуза: строки одного вуза его делят; пока список не прочитан - как в строке.
  const favored = id === null ? false : (favorites.isFavored(id) ?? row.favored);
  const missing = p.valueMissing;
  // Третье - сумма: стоимость пишется моноширинным, как все суммы приложения (`ui/Money.tsx`); «нет данных» - обычный текст.
  const facts: readonly ProgramFact[] = [
    [p.colCountry, row.countryName ? row.countryName[lang] : missing, false],
    [p.colCost, row.tuition ? tuitionLabel(row.tuition, lang, p.approx) : missing, row.tuition !== null],
    [p.colIntake, row.nextStartMonth ? monthLabel(row.nextStartMonth, lang) : missing, false],
  ];
  const known = row.countryName !== null || row.tuition !== null || row.nextStartMonth !== null;
  const note = id === null ? p.universityMissing : !row.programFound ? p.programMissing : null;
  return (
    <HubCard testID={`program-${row.ref.institution_photo_key}`} style={{ padding: 16, gap: 12 }}>
      {id !== null ? (
        // Вуз - строка-переход в его карточку каталога. Названия программ и вузов - на языке каталога (веб: `lang="en"`).
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${row.institutionName ?? ""}. ${row.ref.program_hint}`}
          accessibilityLanguage="en"
          onPress={() => open(universityRoute(id))}
          testID={`program-uni-${id}`}
          style={({ pressed }) => ({ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.7 : 1 })}
        >
          <IconTile icon={Landmark} size={40} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="body" style={font.rowTitle}>
              {row.institutionName}
            </Text>
            <Text variant="secondary" tone="text2" style={font.sub}>
              {row.ref.program_hint}
            </Text>
          </View>
          <Chevron />
        </Pressable>
      ) : (
        <View style={{ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <IconTile icon={Landmark} size={40} />
          <Text variant="body" accessibilityLanguage="en" style={[font.rowTitle, { flex: 1 }]}>
            {row.ref.program_hint}
          </Text>
        </View>
      )}
      {/* Честная оговорка: вуза или точной программы в каталоге нет, направление - ориентир. */}
      {note ? (
        <Text variant="caption" tone="text2">
          {note}
        </Text>
      ) : null}
      {known ? <ProgramFacts facts={facts} /> : null}
      {id !== null ? (
        <View style={{ gap: 6 }}>
          <FavoriteButton favored={favored} name={row.institutionName ?? ""} onToggle={() => favorites.toggle(id, !favored)} testID={`program-fav-${id}`} />
          {favorites.failedId === id ? (
            <Text variant="caption" tone="error" accessibilityRole="alert" testID={`program-fav-error-${id}`} style={{ textAlign: "center" }}>
              {p.favoriteError}
            </Text>
          ) : null}
        </View>
      ) : null}
    </HubCard>
  );
}
