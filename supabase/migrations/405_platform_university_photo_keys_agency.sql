-- ============================================================
-- 405_platform_university_photo_keys_agency.sql
--
-- Фото карточек Китая с сайтов агентств China Admissions, studyinchina и eduprchina (решение владельца 07.12.2026 «да мой риск /
-- ставь», узкая категория прав `agency_media_owner_accepted`, src/lib/university-photo-rights.ts). Проверка карточки допускает
-- только ключи фото из закрытого списка `value->>'photoKey' IN (...)` (151, 353, 365); он равен ключам
-- src/lib/university-photo-library.json. Добавляются ровно 9 ключей новых записей библиотеки, по одному на карточку (ключ фото
-- равен ключу карточки). Остальная проверка карточки не меняется.
--
-- Тело `platform_private.valid_university_content(jsonb)` меняется заменой одного проверенного фрагмента (шаблон 353, 365):
-- список должен встретиться ровно один раз и содержать опорные ключи sunway, city-malaysia, inti-penang (353) и
-- anhui-jianzhu-university (365), иначе миграция падает, ничего не меняя. CREATE OR REPLACE сохраняет владельца, STABLE,
-- пустой search_path и права (клиентским ролям функция недоступна). Данные не трогаются. Forward-only: повтор отказывает
-- a405_already_applied. Файл самодостаточен: при смене номера достаточно переименовать его (в тексте номер только в префиксе a405).
-- ============================================================

BEGIN;

DO $a405$
DECLARE
  definition TEXT;
  found TEXT[];
  old_list TEXT;
  new_keys CONSTANT TEXT[] := ARRAY['china-west-normal-university', 'fujian-agriculture-and-forestry-university', 'henan-university-of-science-and-technology', 'huanghuai-university', 'zhejiang-university-of-science-and-technology', 'bohai-university', 'shanghai-lixin-university-of-accounting-and-finance', 'university-of-science-and-technology-liaoning', 'fuzhou-university-of-international-studies-and-trade'];
  k TEXT;
  occurrences INTEGER;
BEGIN
  definition := pg_get_functiondef('platform_private.valid_university_content(jsonb)'::regprocedure);
  occurrences := (SELECT count(*) FROM regexp_matches(definition, 'value->>''photoKey'' IN \(([^)]*)\)', 'g'));
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'a405_replace_drift: photoKey allow-list occurs % times in the university validator; review migration 405', occurrences;
  END IF;
  found := regexp_match(definition, 'value->>''photoKey'' IN \(([^)]*)\)');
  old_list := found[1];
  IF strpos(old_list, '''' || new_keys[1] || '''') > 0 THEN
    RAISE EXCEPTION 'a405_already_applied' USING ERRCODE = '55000';
  END IF;
  IF strpos(old_list, '''sunway''') = 0 OR strpos(old_list, '''city-malaysia''') = 0 OR strpos(old_list, '''inti-penang''') = 0
     OR strpos(old_list, '''anhui-jianzhu-university''') = 0 THEN
    RAISE EXCEPTION 'a405_replace_drift: photoKey allow-list lost its anchor keys; review migration 405';
  END IF;
  FOREACH k IN ARRAY new_keys LOOP
    IF strpos(old_list, '''' || k || '''') > 0 THEN
      RAISE EXCEPTION 'a405_replace_drift: key % is already in the allow-list', k;
    END IF;
    old_list := old_list || ',''' || k || '''';
  END LOOP;
  EXECUTE replace(definition, found[1], old_list);
END
$a405$;

COMMIT;
