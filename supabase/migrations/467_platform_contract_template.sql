-- 467_platform_contract_template: «Договор» из карточки лида (решение владельца 26.12.2026: «пока это используй», с правкой
-- готового PDF). Шаблон — файл .docx в ОДНОЙ папке «Базы знаний» с кодом source_key = 'sales.contract_template'. В репозиторий
-- он не попадает (в нём реквизиты компании): его кладёт и меняет администратор в «Базе знаний». Читает только сотрудник, которому
-- виден конкретный лид (lead.read). Метки вида {client_name} подставляет сервер приложения.
-- Forward-only: повтор - a467_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
BEGIN;

DO $a467_guard$
BEGIN
  IF to_regprocedure('platform.contract_template_v1(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a467_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.kb_nodes') IS NULL
     OR to_regprocedure('private.platform_can_read_canonical_lead(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a467_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a467_guard$;

-- Пустая папка в «Внутренней базе EVO» каждой организации с активным администратором (как у «Быстрых ответов», 433):
-- задать source_key в интерфейсе нельзя. Повторный вызов ничего не меняет и возвращает число созданных папок.
CREATE FUNCTION platform_private.contract_template_seed_v1()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE made INTEGER;
BEGIN
  INSERT INTO platform_private.kb_nodes(organization_id, area, kind, title, description, source_key, updated_by)
  SELECT o.id, 'internal', 'folder', 'Шаблон договора',
    'Сюда — файл договора .docx (до 5 МБ): CRM берёт самый свежий. Места для данных клиента пишите метками в фигурных скобках: '
    || '{contract_number} {contract_date} {client_name} {passport} {passport_series} {passport_number} {passport_issued_date} '
    || '{passport_issued_by} {client_address} {client_phone} {client_email} {program} {country} {review_days} {price} '
    || '{price_words} {price_currency} {stage1} {stage1_words} {stage1_currency} (и так же stage2, stage3) {currency_code}.',
    'sales.contract_template', m.id
  FROM platform.organizations o
  CROSS JOIN LATERAL (
    SELECT id FROM platform.organization_memberships
    WHERE organization_id = o.id AND "current_role" = 'admin'::platform.business_role AND status = 'active'
    ORDER BY created_at, id LIMIT 1
  ) m
  ON CONFLICT (organization_id, source_key) DO NOTHING;
  GET DIAGNOSTICS made = ROW_COUNT;
  RETURN made;
END;
$$;
REVOKE ALL ON FUNCTION platform_private.contract_template_seed_v1() FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
SELECT platform_private.contract_template_seed_v1();

-- Самый свежий готовый и проверенный антивирусом .docx прямо в папке шаблона: метаданные и части (байты читает сервер).
-- NULL — в папке ещё нет такого файла.
CREATE FUNCTION platform.contract_template_v1(p_organization_id UUID, p_lead_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE folder UUID; n platform_private.kb_nodes; b platform_private.kb_blobs;
BEGIN
  IF p_organization_id IS NULL OR p_lead_id IS NULL
     OR NOT private.platform_can_read_canonical_lead(p_organization_id, p_lead_id) THEN
    RAISE EXCEPTION 'contract_template_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT k.id INTO folder FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.source_key = 'sales.contract_template'
    AND k.area = 'internal' AND k.kind = 'folder' AND k.deleted_at IS NULL AND k.archived_at IS NULL;
  SELECT k.* INTO n FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.parent_id = folder AND k.area = 'internal' AND k.kind = 'file'
    AND k.deleted_at IS NULL AND k.archived_at IS NULL AND lower(k.title) LIKE '%.docx'
    AND EXISTS (
      SELECT 1 FROM platform_private.kb_blobs x
      WHERE x.id = k.blob_id AND x.organization_id = k.organization_id AND x.area = 'internal'
        AND x.state = 'ready' AND x.scan_status = 'clean' AND x.byte_size <= 5242880)
  ORDER BY k.updated_at DESC, k.id DESC
  LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x WHERE x.id = n.blob_id AND x.organization_id = p_organization_id;
  RETURN jsonb_build_object('title', n.title, 'blob', to_jsonb(b) || jsonb_build_object('parts', (
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
    FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id)));
END;
$$;

REVOKE ALL ON FUNCTION platform.contract_template_v1(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.contract_template_v1(UUID, UUID) TO authenticated;

COMMIT;
