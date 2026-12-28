-- ============================================================
-- 500_platform_university_photo_keys_catalog_103.sql
--
-- Замена фото 103 вузов каталога (задача владельца 29.12.2026). У 98 карточек ключ фото уже есть и не меняется. Пяти карточкам
-- нужен новый ключ: INTI College Sabah, Southwest University of Science and Technology, Xuzhou University of Technology и
-- Yangzhou University фото не имели, а Sunway College показывал фото Sunway University (общий ключ sunway).
-- Проверка карточки допускает только ключи фото из закрытого списка `value->>'photoKey' IN (...)` (151, 353, 365, 405, 426, 428, 441);
-- он равен ключам src/lib/university-photo-library.json. Остальная проверка карточки не меняется.
--
-- Тело `platform_private.valid_university_content(jsonb)` меняется заменой одного проверенного фрагмента (шаблон 353-441): список
-- должен встретиться ровно один раз и содержать опорные ключи прежних миграций, иначе миграция падает, ничего не меняя. CREATE OR
-- REPLACE сохраняет владельца, STABLE, пустой search_path и права (клиентским ролям функция недоступна). Данные не трогаются: сами
-- карточки меняет scripts/catalog/card-photo-keys-sql.mjs после выпуска. Forward-only: повтор отказывает a500_already_applied.
-- ============================================================

BEGIN;

DO $a500$
DECLARE
  definition TEXT;
  found TEXT[];
  old_list TEXT;
  new_keys CONSTANT TEXT[] := ARRAY['inti-sabah',
    'sunway-college',
    'southwest-university-of-science-and-technology',
    'xuzhou-university-of-technology',
    'yangzhou-university'];
  k TEXT;
  occurrences INTEGER;
BEGIN
  definition := pg_get_functiondef('platform_private.valid_university_content(jsonb)'::regprocedure);
  occurrences := (SELECT count(*) FROM regexp_matches(definition, 'value->>''photoKey'' IN \(([^)]*)\)', 'g'));
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'a500_replace_drift: photoKey allow-list occurs % times in the university validator; review migration 500', occurrences;
  END IF;
  found := regexp_match(definition, 'value->>''photoKey'' IN \(([^)]*)\)');
  old_list := found[1];
  IF strpos(old_list, '''' || new_keys[1] || '''') > 0 THEN
    RAISE EXCEPTION 'a500_already_applied' USING ERRCODE = '55000';
  END IF;
  IF strpos(old_list, '''sunway''') = 0 OR strpos(old_list, '''city-malaysia''') = 0 OR strpos(old_list, '''inti-penang''') = 0
     OR strpos(old_list, '''anhui-jianzhu-university''') = 0 OR strpos(old_list, '''bohai-university''') = 0
     OR strpos(old_list, '''hebei-vocational-university-of-industry-and-technology''') = 0
     OR strpos(old_list, '''south-china-business-college-guangdong-university-of''') = 0
     OR strpos(old_list, '''beibu-gulf-university''') = 0 THEN
    RAISE EXCEPTION 'a500_replace_drift: photoKey allow-list lost its anchor keys; review migration 500';
  END IF;
  FOREACH k IN ARRAY new_keys LOOP
    IF strpos(old_list, '''' || k || '''') > 0 THEN
      RAISE EXCEPTION 'a500_replace_drift: key % is already in the allow-list', k;
    END IF;
    old_list := old_list || ',''' || k || '''';
  END LOOP;
  EXECUTE replace(definition, found[1], old_list);
END
$a500$;

COMMIT;
