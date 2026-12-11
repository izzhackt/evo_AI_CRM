-- ============================================================
-- 441_platform_university_photo_keys_china_4.sql
--
-- Фото карточки вуза Китая «Beibu Gulf University» (Циньчжоу), присланное владельцем 10.12.2026 (архив part1) и найденное в
-- оригинале на официальном сайте вуза (правило Р3, src/lib/university-photo-rights.ts).
-- Проверка карточки допускает только ключи фото из закрытого списка `value->>'photoKey' IN (...)` (151, 353, 365, 405, 426, 428); он
-- равен ключам src/lib/university-photo-library.json. Добавляется ровно 1 ключ новой записи библиотеки (ключ фото равен ключу
-- карточки). Остальная проверка карточки не меняется.
--
-- Тело `platform_private.valid_university_content(jsonb)` меняется заменой одного проверенного фрагмента (шаблон 353, 365, 405, 426, 428):
-- список должен встретиться ровно один раз и содержать опорные ключи sunway, city-malaysia, inti-penang (353),
-- anhui-jianzhu-university (365), bohai-university (405), hebei-vocational-university-of-industry-and-technology (426) и
-- south-china-business-college-guangdong-university-of (428), иначе миграция падает, ничего не меняя. CREATE OR REPLACE сохраняет
-- владельца, STABLE, пустой search_path и права (клиентским ролям функция недоступна). Данные не трогаются. Forward-only: повтор
-- отказывает a441_already_applied. Файл самодостаточен: при смене номера достаточно переименовать его (в тексте номер только в
-- префиксе a441).
-- ============================================================

BEGIN;

DO $a441$
DECLARE
  definition TEXT;
  found TEXT[];
  old_list TEXT;
  new_keys CONSTANT TEXT[] := ARRAY['beibu-gulf-university'];
  k TEXT;
  occurrences INTEGER;
BEGIN
  definition := pg_get_functiondef('platform_private.valid_university_content(jsonb)'::regprocedure);
  occurrences := (SELECT count(*) FROM regexp_matches(definition, 'value->>''photoKey'' IN \(([^)]*)\)', 'g'));
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'a441_replace_drift: photoKey allow-list occurs % times in the university validator; review migration 441', occurrences;
  END IF;
  found := regexp_match(definition, 'value->>''photoKey'' IN \(([^)]*)\)');
  old_list := found[1];
  IF strpos(old_list, '''' || new_keys[1] || '''') > 0 THEN
    RAISE EXCEPTION 'a441_already_applied' USING ERRCODE = '55000';
  END IF;
  IF strpos(old_list, '''sunway''') = 0 OR strpos(old_list, '''city-malaysia''') = 0 OR strpos(old_list, '''inti-penang''') = 0
     OR strpos(old_list, '''anhui-jianzhu-university''') = 0 OR strpos(old_list, '''bohai-university''') = 0
     OR strpos(old_list, '''hebei-vocational-university-of-industry-and-technology''') = 0
     OR strpos(old_list, '''south-china-business-college-guangdong-university-of''') = 0 THEN
    RAISE EXCEPTION 'a441_replace_drift: photoKey allow-list lost its anchor keys; review migration 441';
  END IF;
  FOREACH k IN ARRAY new_keys LOOP
    IF strpos(old_list, '''' || k || '''') > 0 THEN
      RAISE EXCEPTION 'a441_replace_drift: key % is already in the allow-list', k;
    END IF;
    old_list := old_list || ',''' || k || '''';
  END LOOP;
  EXECUTE replace(definition, found[1], old_list);
END
$a441$;

COMMIT;
