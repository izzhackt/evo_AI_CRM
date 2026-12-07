\set ON_ERROR_STOP on
-- End-of-chain capture for the document catalog (migration 406, задача владельца 07.12.2026). Read only: prints one line
-- «DOCUMENT_CATALOG_STATE <json>» with the kinds, groups and exact label aliases the database holds and the default
-- checklist of each list key (CN, MY; IT, CZ, PL since 408). scripts/checks/check-document-catalog-sql.mjs compares it with src/lib/portal/document-catalog.ts,
-- the one source: a later migration or a catalog edit that leaves the other side behind fails the migration boundary.
SELECT 'DOCUMENT_CATALOG_STATE ' || jsonb_build_object(
  'kinds', (SELECT jsonb_agg(jsonb_build_object('code', k.code, 'label', k.label, 'group', k.default_group_code) ORDER BY k.sort_order)
    FROM platform_private.document_kinds k),
  'groups', (SELECT jsonb_agg(jsonb_build_object('code', g.code, 'label', g.label) ORDER BY g.sort_order)
    FROM platform_private.document_groups g),
  'aliases', (SELECT jsonb_object_agg(a.label, a.kind_code) FROM platform_private.document_kind_aliases a),
  'checklists', jsonb_build_object(
    'CN', (SELECT jsonb_agg(jsonb_build_object('position', l.item_position, 'label', l.label, 'groupLabel', l.group_label,
      'kind', l.kind_code, 'group', l.group_code) ORDER BY l.item_position) FROM platform_private.default_document_checklist('CN') l),
    'MY', (SELECT jsonb_agg(jsonb_build_object('position', l.item_position, 'label', l.label, 'groupLabel', l.group_label,
      'kind', l.kind_code, 'group', l.group_code) ORDER BY l.item_position) FROM platform_private.default_document_checklist('MY') l),
    'IT', (SELECT jsonb_agg(jsonb_build_object('position', l.item_position, 'label', l.label, 'groupLabel', l.group_label,
      'kind', l.kind_code, 'group', l.group_code) ORDER BY l.item_position) FROM platform_private.default_document_checklist('IT') l),
    'CZ', (SELECT jsonb_agg(jsonb_build_object('position', l.item_position, 'label', l.label, 'groupLabel', l.group_label,
      'kind', l.kind_code, 'group', l.group_code) ORDER BY l.item_position) FROM platform_private.default_document_checklist('CZ') l),
    'PL', (SELECT jsonb_agg(jsonb_build_object('position', l.item_position, 'label', l.label, 'groupLabel', l.group_label,
      'kind', l.kind_code, 'group', l.group_code) ORDER BY l.item_position) FROM platform_private.default_document_checklist('PL') l)
  )
)::TEXT;
