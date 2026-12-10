-- ============================================================
-- 426_platform_university_photo_keys_china_2.sql
--
-- Фото карточек вузов Китая, присланные владельцем 10.12.2026 (официальные сайты вузов, правило Р3, src/lib/university-photo-rights.ts).
-- Проверка карточки допускает только ключи фото из закрытого списка `value->>'photoKey' IN (...)` (151, 353, 365, 405); он равен
-- ключам src/lib/university-photo-library.json. Добавляются ровно 10 ключей новых записей библиотеки, по одному на карточку
-- (ключ фото равен ключу карточки). Остальная проверка карточки не меняется.
--
-- Тело `platform_private.valid_university_content(jsonb)` меняется заменой одного проверенного фрагмента (шаблон 353, 365, 405):
-- список должен встретиться ровно один раз и содержать опорные ключи sunway, city-malaysia, inti-penang (353),
-- anhui-jianzhu-university (365) и bohai-university (405), иначе миграция падает, ничего не меняя. CREATE OR REPLACE сохраняет
-- владельца, STABLE, пустой search_path и права (клиентским ролям функция недоступна). Данные не трогаются. Forward-only: повтор
-- отказывает a426_already_applied. Файл самодостаточен: при смене номера достаточно переименовать его (в тексте номер только
-- в префиксе a426).
-- ============================================================

BEGIN;

DO $a426$
DECLARE
  definition TEXT;
  found TEXT[];
  old_list TEXT;
  new_keys CONSTANT TEXT[] := ARRAY['hebei-vocational-university-of-industry-and-technology', 'hubei-university-of-technology', 'neusoft-institute-guangdong', 'shanghai-university-of-electric-power', 'shenyang-agricultural-university', 'shenyang-jianzhu-university', 'southwest-petroleum-university', 'zhejiang-normal-university', 'chongqing-institute-of-foreign-studies', 'shandong-university-of-science-and-technology'];
  k TEXT;
  occurrences INTEGER;
BEGIN
  definition := pg_get_functiondef('platform_private.valid_university_content(jsonb)'::regprocedure);
  occurrences := (SELECT count(*) FROM regexp_matches(definition, 'value->>''photoKey'' IN \(([^)]*)\)', 'g'));
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'a426_replace_drift: photoKey allow-list occurs % times in the university validator; review migration 426', occurrences;
  END IF;
  found := regexp_match(definition, 'value->>''photoKey'' IN \(([^)]*)\)');
  old_list := found[1];
  IF strpos(old_list, '''' || new_keys[1] || '''') > 0 THEN
    RAISE EXCEPTION 'a426_already_applied' USING ERRCODE = '55000';
  END IF;
  IF strpos(old_list, '''sunway''') = 0 OR strpos(old_list, '''city-malaysia''') = 0 OR strpos(old_list, '''inti-penang''') = 0
     OR strpos(old_list, '''anhui-jianzhu-university''') = 0 OR strpos(old_list, '''bohai-university''') = 0 THEN
    RAISE EXCEPTION 'a426_replace_drift: photoKey allow-list lost its anchor keys; review migration 426';
  END IF;
  FOREACH k IN ARRAY new_keys LOOP
    IF strpos(old_list, '''' || k || '''') > 0 THEN
      RAISE EXCEPTION 'a426_replace_drift: key % is already in the allow-list', k;
    END IF;
    old_list := old_list || ',''' || k || '''';
  END LOOP;
  EXECUTE replace(definition, found[1], old_list);
END
$a426$;

COMMIT;
