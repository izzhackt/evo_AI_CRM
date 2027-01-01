import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import ts from 'typescript';
import * as manageContract from '../src/lib/university-manage-contract.ts';
import * as organizationTime from '../src/lib/platform-organization-time.ts';
import * as studyCountries from '../src/lib/study-countries.ts';
import { planImport } from '../scripts/catalog/import-catalog-costs.mjs';
import { normalizeManageQuery, isManageTimestamp, parseManageCursor, parseManageRoute, parseManageListContext, manageListContext, manageListHref, manageEditorHref, parseManageDraftPage } from '../src/lib/university-manage-contract.ts';
const id = n => `11111111-1111-4111-8111-${String(n).padStart(12,'0')}`;
const time = '2026-09-21T10:00:00.123456Z';
const cursor = (q='', n=1, createdAt=time) => JSON.stringify({q,createdAt,id:id(n)});
const route = q => parseManageRoute(new URLSearchParams(q));
// Pure contract inputs use existing reviewed content; these are not database fixtures or Auth evidence.
const content = JSON.parse(readFileSync(new URL('../src/lib/server/university-catalog-reviewed-china.json',import.meta.url),'utf8'))[0].content;
const row = n => ({id:id(n),institutionId:null,baseVersion:0,createdAt:time,content,reason:'Review',status:'draft',reviewKind:'content'});
const page = items => ({organizationId:id(999),query:'',items,nextCursor:null});
test('literal query normalization and invalid control/length boundaries',()=>{
 assert.equal(normalizeManageQuery('  50%_大学  '),'50%_大学');
 for(const q of ['a\nb','a\u0085b','x'.repeat(201),null]) assert.equal(normalizeManageQuery(q),null);
 assert.equal(normalizeManageQuery('x'.repeat(200)).length,200);
});
test('cursor keeps microseconds, validates real calendar and canonical query binding',()=>{
 assert.equal(parseManageCursor(cursor('CN'),'CN').createdAt,time);
 for(const t of ['2026-02-29T10:00:00.123456Z','2026-09-21T24:00:00.123456Z','2026-09-21T10:00:00.123Z','0000-01-01T00:00:00.000000Z']) assert.equal(isManageTimestamp(t),false);
 assert.equal(isManageTimestamp('2024-02-29T00:00:00.000001Z'),true);
 assert.equal(parseManageCursor(cursor('CN'),'MY'),null);
 assert.equal(parseManageCursor(JSON.stringify({q:'',createdAt:time,id:null}),''),null);
 assert.equal(parseManageCursor(' '+cursor(),''),null);
 const v8=JSON.stringify({q:'',createdAt:time,id:'aaaaaaaa-aaaa-8aaa-8aaa-aaaaaaaaaaaa'});
 assert.ok(parseManageCursor(v8,''));
 assert.equal(parseManageCursor(v8.toUpperCase(),''),null);
});
test('route rejects duplicate, mixed, unknown and array parameters',()=>{
 for(const q of ['q=a&q=b','new=1&edit='+id(1),'new=1&q=a','q=a&listContext=x','unknown=1','new=2','draft=no','cursor=x']) assert.equal(route(q),null,q);
 assert.equal(parseManageRoute([['q',['a','b']]]),null);
 assert.equal(route('q=CN').index.cursor,null);
 assert.equal(route('new=1').mode,'new');
});
test('closed canonical listContext cannot smuggle a URL or duplicate key',()=>{
 const index={q:'%_ &CN',cursor:cursor('%_ &CN')}, context=manageListContext(index);
 assert.deepEqual(parseManageListContext(context),index);
 for(const bad of ['{"q":"","q":"CN","cursor":null}','{"cursor":null,"q":""}','{"q":"","cursor":null,"href":"https://evil.test"}',JSON.stringify({q:' CN ',cursor:null}),' '.repeat(4097)]) assert.equal(parseManageListContext(bad),null);
 assert.equal(manageListContext({q:'',cursor:null}),null);
 assert.equal(manageEditorHref('new','1','{"q":"","cursor":null}'),'/universities/manage?new=1');
 assert.equal(parseManageRoute(new URLSearchParams('intakeIds=1')),null,'the removed «номера наборов» mode is no route');
 for(const mode of ['draft','edit','template','new','batch']) {
  const href=manageEditorHref(mode,['new','batch'].includes(mode)?'1':mode==='template'?'apu':id(1),context);
  const parsed=parseManageRoute(new URL(href,'https://local.test').searchParams);
  assert.equal(parsed.listContext,context);
  assert.equal(manageListHref(parseManageListContext(parsed.listContext)),manageListHref(index));
 }
 assert.equal(manageListHref({q:'',cursor:null}),'/universities/manage');
});
test('page validates tenant/query/closed envelope, payload and mixed-key ordering',()=>{
 assert.deepEqual(parseManageDraftPage(page([]),id(999),{q:'',cursor:null}),{items:[],nextCursor:null});
 assert.ok(parseManageDraftPage(page([row(1),row(2)]),id(999),{q:'',cursor:null}));
 for(const value of [{...page([]),organizationId:id(998)},{...page([]),query:'CN'},{...page([]),extra:true},page([row(2),row(1)]),page([row(1),row(1)]),page([{...row(1),reviewKind:'other'}])]) assert.equal(parseManageDraftPage(value,id(999),{q:'',cursor:null}),null);
 assert.equal(parseManageDraftPage(page([row(1)]),id(999),{q:'',cursor:cursor()}),null);
 assert.ok(parseManageDraftPage(page([row(2)]),id(999),{q:'',cursor:cursor()}));
 const older={...row(1),createdAt:'2026-09-21T10:00:00.123455Z'};
 assert.ok(parseManageDraftPage(page([older]),id(999),{q:'',cursor:cursor()}));
});
test('next cursor requires fifty rows and exact last row, no guessed totals',()=>{
 const items=Array.from({length:50},(_,n)=>row(n+1));
 const value={...page(items),nextCursor:{createdAt:time,id:id(50)}};
 assert.equal(parseManageDraftPage(value,id(999),{q:'',cursor:null}).nextCursor,cursor('',50));
 for(const invalid of [{...value,items:items.slice(1)},{...value,nextCursor:{createdAt:time,id:id(49)}},{...value,nextCursor:{createdAt:time,id:id(50),total:51}},page([...items,row(51)])]) assert.equal(parseManageDraftPage(invalid,id(999),{q:'',cursor:null}),null);
});

test('navigation lifecycle preserves a filtered page across each editor and resets only the index query',()=>{
 const index={q:'50%_大学',cursor:cursor('50%_大学')};
 const context=manageListContext(index);
 for(const [mode,value] of [['draft',id(1)],['edit',id(2)],['template','reviewed-template'],['new','1'],['batch','1']]) {
  const url=new URL(manageEditorHref(mode,value,context),'https://example.test');
  const parsed=parseManageRoute(url.searchParams);
  assert.equal(parsed.kind,'editor');
  assert.deepEqual(parseManageListContext(parsed.listContext),index);
  assert.deepEqual(parseManageRoute(new URL(manageListHref(index),'https://example.test').searchParams),{kind:'index',index});
 }
 const searched=route(new URLSearchParams({q:'other'}).toString());
 assert.deepEqual(searched,{kind:'index',index:{q:'other',cursor:null}});
 assert.deepEqual(route(''),{kind:'index',index:{q:'',cursor:null}});
});

// QA №73: с полуночи до 6:00 по Бишкеку день по UTC ещё вчерашний. Города, курсы, стоимость и новая карточка вуза берут
// день по Бишкеку; с ним же сравнивают действие сохранения и база (миграция 520).
const rpcCalls = [];
globalThis.__catalogueNightRpc = rpcCalls;
const stubUrl = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
// Действие сохранения географии с подменёнными сессией, кешем и базой.
registerHooks({ resolve(specifier, context, next) {
  if (!context.parentURL?.endsWith('/catalog-geography-actions.ts')) return next(specifier, context);
  if (specifier === './platform-guards') return { shortCircuit: true, url: stubUrl(`export async function requirePlatformStaffActor(){return {systemRole:'admin',permissionKeys:[],assignments:[],presentationRole:null,organizationId:'${id(1)}'};}`) };
  if (specifier === 'next/cache') return { shortCircuit: true, url: stubUrl('export function revalidatePath(){} export function revalidateTag(){}') };
  if (specifier === './supabase/server') return { shortCircuit: true, url: stubUrl('export async function createSupabaseServerClient(){return {schema(){return {async rpc(name,args){globalThis.__catalogueNightRpc.push({name,args});return {data:null,error:{code:"XX000"}};}};}};}') };
  if (specifier === './server/action-form-fields') return { shortCircuit: true, url: new URL('../src/lib/server/action-form-fields.ts', import.meta.url).href };
  return next(specifier, context);
} });
const pageElement = async (file, params) => {
  const require = createRequire(import.meta.url);
  const stubs = {
    '@/lib/platform-guards': { requireV3PageActor: async () => ({ organizationId: id(1) }) },
    '@/lib/platform-access': { isStaffPreview: () => false, staffHasPermission: () => true },
    '@/lib/platform-organization-time': organizationTime,
    '@/lib/study-countries': studyCountries,
    '@/lib/university-manage-contract': manageContract,
    '@/lib/platform-university-catalog': { universityUuid: (value) => value },
    '@/lib/v3/university-source': { readStaffUniversities: async () => ({ items: [{ content, version: 1 }] }) },
    '@/lib/v3/catalog-geography-source': { canManageCatalogGeography: () => true, canConfirmAgencyCosts: () => true, geographyPhotoBase: () => '', readStaffCatalogGeography: async () => ({ cities: [], countries: [] }), readStaffInstitutionGeography: async () => null, readStaffCatalogGeographyBrowse: async () => null },
    'next/navigation': { notFound: () => { throw new Error('not found'); }, redirect: () => { throw new Error('redirect'); } },
  };
  // Остальное страница только передаёт дальше: вместо частей интерфейса — пустые заглушки.
  const empty = new Proxy({}, { get: (_, name) => (name === '__esModule' ? true : () => null) });
  const code = ts.transpileModule(readFileSync(new URL(`../src/app/(staff)/universities/${file}/page.tsx`, import.meta.url), 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', code)((name) => stubs[name] ?? (name === 'react/jsx-runtime' || name.startsWith('node:') ? require(name) : empty), compiled, compiled.exports);
  return compiled.exports.default({ params: Promise.resolve(params), searchParams: Promise.resolve(params) });
};
const propValue = (node, read) => {
  if (Array.isArray(node)) { for (const child of node) { const found = propValue(child, read); if (found !== undefined) return found; } return undefined; }
  if (!node || typeof node !== 'object' || !node.props) return undefined;
  return read(node.props) ?? propValue(Object.values(node.props), read);
};
test('at night the city, rate and cost forms offer the Bishkek day, the save action takes it and refuses tomorrow', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T19:30:00.000Z') }); // 2 января, 01:30 по Бишкеку
  const { mutateCatalogGeographyAction } = await import('../src/lib/catalog-geography-actions.ts');
  const offered = [];
  for (const [file, params] of [['rates', {}], ['cities', { new: 'CN' }], ['[id]', { id: id(3) }]]) {
    offered.push(propValue(await pageElement(file, params), (props) => props.today));
  }
  const save = (asOf) => {
    const form = new FormData();
    form.set('operation', 'fx_rate_set'); form.set('request_id', id(2));
    form.set('payload', JSON.stringify({ currency: 'CNY', asOf, unitsPerUsd: 7.1, sourceName: null, sourceUrl: null }));
    return mutateCatalogGeographyAction({ status: 'idle', requestId: '', operation: null, reason: null }, form);
  };
  for (const day of offered) await save(day);
  const tomorrow = await save('2027-01-03');
  // Предложенный день по Бишкеку (по UTC ещё 1 января) дошёл до базы, а завтрашний действие отклонило само.
  assert.deepEqual(offered, ['2027-01-02', '2027-01-02', '2027-01-02']);
  assert.deepEqual(rpcCalls.map((call) => call.args.p_as_of), offered);
  assert.equal(tomorrow.status, 'invalid');
  assert.equal(propValue(await pageElement('manage', { new: '1' }), (props) => props.content?.verifiedOn), '2027-01-02');
});
test('at night the cost import takes a file dated today in Bishkek and refuses tomorrow', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T19:30:00.000Z') }); // 2 января, 01:30 по Бишкеку
  // Одна строка агентства с подтверждением и один курс: три даты файла.
  const problems = (day) => planImport({
    schemaVersion: 1,
    rows: [{ importKey: 'night:1', institutionId: id(3), costKind: 'tuition', period: 'year', amountMin: '1000', currency: 'CNY',
      sourceKind: 'agency', sourceName: 'Synthetic agency', sourceUrl: 'https://agency.example.org/fees', verifiedOn: day,
      confirmation: { confirmedOn: day, reason: 'Synthetic confirmation' } }],
    fxRates: [{ currency: 'CNY', asOf: day, unitsPerUsd: '7.1', sourceName: 'Synthetic bank' }],
  }, { fileSha256: '0'.repeat(64), organizationId: id(1) }).problems;
  assert.deepEqual(problems('2027-01-02'), []);
  assert.equal(problems('2027-01-03').length, 3);
});
