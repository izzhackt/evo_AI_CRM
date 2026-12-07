\set ON_ERROR_STOP on
-- Migration 412 race worker: picks the race lead with request :request; holds its transaction :hold seconds
-- after the call; prints A412_RACE_RESULT=<case id> or A412_RACE_RESULT=<error> <detail>.
BEGIN;
SELECT set_config('request.jwt.claims', claims, TRUE) IS NOT NULL AS claims_set FROM public.a412_race_state \gset
SET LOCAL ROLE authenticated;
SELECT set_config('evo.a412_request', :'request', TRUE) IS NOT NULL AS request_set \gset
DO $a412_worker$
DECLARE result JSONB; detail TEXT;
BEGIN
  result := platform.create_admissions_case_from_lead_v1('41100000-0000-4000-8000-000000000001',
    current_setting('evo.a412_request')::UUID, (SELECT lead_id FROM public.a412_race_state), NULL);
  RAISE NOTICE 'A412_RACE_RESULT=%', result ->> 'student_case_id';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
  RAISE NOTICE 'A412_RACE_RESULT=% %', SQLERRM, detail;
END
$a412_worker$;
RESET ROLE;
SELECT pg_advisory_xact_lock(410410001) WHERE :hold > 0;
SELECT pg_sleep(:hold);
COMMIT;
