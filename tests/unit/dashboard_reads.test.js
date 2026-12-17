// tests/unit/dashboard_reads.test.js
// #706: the two dashboard reads. Drives the REAL adapter (getDashboardPages, getDashboardWidgets)
// with RAW api stubs installed before the adapter import and the session disarmed, so the page
// order, the tombstone removal and the unknown-page refusal are the adapter's own work, and the
// two legacy tools on top of it.
//
// Run via: npm run test:unit-js
// Or: node tests/unit/dashboard_reads.test.js

process.env.ACTUAL_SERVER_URL     = process.env.ACTUAL_SERVER_URL     ?? 'http://localhost:5006';
process.env.ACTUAL_BUDGET_SYNC_ID = process.env.ACTUAL_BUDGET_SYNC_ID ?? '00000000-0000-0000-0000-000000000000';
process.env.ACTUAL_PASSWORD       = process.env.ACTUAL_PASSWORD       ?? 'stub-password-for-unit-test';

let failures = 0;
const pass = (label) => console.log(`  ok: ${label}`);
const fail = (label, d = '') => { console.error(`  FAIL: ${label}${d ? ' (' + d + ')' : ''}`); failures++; };
const check = (cond, label, d = '') => cond ? pass(label) : fail(label, d);

const P_MAIN = '60000000-0000-4000-8000-000000000001';
const P_SECOND = '60000000-0000-4000-8000-000000000002';
const P_TIE = '60000000-0000-4000-8000-000000000003';
const P_EMPTY = '60000000-0000-4000-8000-000000000004';
const UNKNOWN = '60000000-0000-4000-8000-0000000000ff';
const W_1 = '70000000-0000-4000-8000-000000000001';
const W_2 = '70000000-0000-4000-8000-000000000002';
const W_3 = '70000000-0000-4000-8000-000000000003';

// Stored out of display order on purpose; P_TIE shares a sort_order with P_SECOND.
const PAGES = [
  { id: P_TIE, name: 'Tie', sort_order: 32768, tombstone: false },
  { id: P_SECOND, name: 'Second', sort_order: 32768, tombstone: false },
  { id: P_MAIN, name: 'Main', sort_order: 16384, tombstone: false },
  { id: P_EMPTY, name: 'Empty', sort_order: 49152, tombstone: false },
];
const WIDGETS = [
  { id: W_1, dashboard_page_id: P_MAIN, type: 'net-worth-card', width: 4, height: 2, x: 0, y: 0, meta: null, tombstone: false },
  { id: W_2, dashboard_page_id: P_MAIN, type: 'markdown-card', width: 4, height: 2, x: 4, y: 0, meta: { content: 'hello' }, tombstone: false },
  { id: W_3, dashboard_page_id: P_SECOND, type: 'cash-flow-card', width: 8, height: 3, x: 0, y: 0, meta: { name: 'Flow' }, tombstone: false },
];

const apiMod = await import('@actual-app/api');
const apiDefault = (apiMod.default || apiMod);
let pageCalls = 0;
let widgetCalls = [];
apiDefault.sync = async () => {};
apiDefault.getDashboardPages = async () => { pageCalls++; return PAGES.map((p) => ({ ...p })); };
// Like upstream: an unknown page id answers [] with no error.
apiDefault.getDashboardWidgets = async (pageId) => {
  widgetCalls.push(pageId);
  return WIDGETS.filter((w) => pageId === undefined || w.dashboard_page_id === pageId).map((w) => ({ ...w }));
};

const adapterMod = await import('../../dist/src/lib/actual-adapter.js');
adapterMod._setSkipApiInitForTests(true);
const adapter = adapterMod.default;
const { NotFoundRefusal, isPreflightRefusal } = await import('../../dist/src/lib/errors.js');
const pagesTool = (await import('../../dist/src/tools/dashboard_pages_list.js')).default;
const widgetsTool = (await import('../../dist/src/tools/dashboard_widgets_list.js')).default;

const reset = () => { pageCalls = 0; widgetCalls = []; };
const attempt = async (fn) => { try { return { value: await fn(), err: null }; } catch (err) { return { value: null, err }; } };

console.log('\n[#706] adapter.getDashboardPages');
{
  reset();
  const pages = await adapter.getDashboardPages();
  check(pages.map((p) => p.id).join() === [P_MAIN, P_SECOND, P_TIE, P_EMPTY].join(), 'pages come in sort_order, then id', pages.map((p) => p.name).join());
  check(pages.every((p) => !('tombstone' in p)), 'tombstone is dropped from every page');
  check(pages[0].name === 'Main' && pages[0].sort_order === 16384, 'the other fields are returned unchanged');
  check(Object.keys(pages[0]).sort().join() === 'id,name,sort_order', 'a page carries exactly id, name and sort_order', Object.keys(pages[0]).join());
}

console.log('\n[#706] adapter.getDashboardWidgets without a page');
{
  reset();
  const widgets = await adapter.getDashboardWidgets();
  check(widgets.length === 3, 'every widget of every page is returned');
  check(widgets.every((w) => !('tombstone' in w)), 'tombstone is dropped from every widget');
  check(widgets[0].meta === null, 'a null meta stays null');
  check(widgets[1].meta && widgets[1].meta.content === 'hello', 'an object meta is passed through unchanged');
  check(widgets[0].dashboard_page_id === P_MAIN && widgets[0].type === 'net-worth-card' && widgets[0].width === 4 && widgets[0].height === 2 && widgets[0].x === 0 && widgets[0].y === 0, 'the layout fields are returned unchanged');
  check(pageCalls === 0, 'no page read is made without a page id', String(pageCalls));
  check(widgetCalls.length === 1 && widgetCalls[0] === undefined, 'the raw read gets no page id', JSON.stringify(widgetCalls));
}

console.log('\n[#706] adapter.getDashboardWidgets with a page');
{
  reset();
  const widgets = await adapter.getDashboardWidgets(P_MAIN);
  check(widgets.length === 2 && widgets.every((w) => w.dashboard_page_id === P_MAIN), 'only the widgets of that page are returned');
  check(pageCalls === 1 && widgetCalls.length === 1 && widgetCalls[0] === P_MAIN, 'one page read, then one widget read with the id', `${pageCalls} ${JSON.stringify(widgetCalls)}`);
  reset();
  const empty = await adapter.getDashboardWidgets(P_EMPTY);
  check(Array.isArray(empty) && empty.length === 0, 'a listed page with no widgets answers an empty list');
}

console.log('\n[#706] NEGATIVE: an unknown page is refused, never answered with []');
{
  reset();
  const r = await attempt(() => adapter.getDashboardWidgets(UNKNOWN));
  check(r.err instanceof NotFoundRefusal && isPreflightRefusal(r.err), 'the refusal is a typed NotFoundRefusal', String(r.err));
  check(r.err?.message.includes(`Dashboard page "${UNKNOWN}" not found`), 'the message names the page and says not found', r.err?.message);
  check(r.err?.listTool === 'actual_dashboard_pages_list', 'it points at the page list tool', r.err?.listTool);
  check(widgetCalls.length === 0, 'the widget read is never made', JSON.stringify(widgetCalls));
}

console.log('\n[#706] the legacy tools');
{
  reset();
  const pages = await pagesTool.call({});
  check(Array.isArray(pages?.result) && pages.result.length === 4 && pages.result[0].name === 'Main', 'pages tool: { result: ordered array }');
  const all = await widgetsTool.call({});
  check(Array.isArray(all?.result) && all.result.length === 3, 'widgets tool without page_id: every widget');
  const one = await widgetsTool.call({ page_id: P_SECOND });
  check(one?.result?.length === 1 && one.result[0].id === W_3, 'widgets tool with page_id: that page only');
  reset();
  const r = await attempt(() => widgetsTool.call({ page_id: UNKNOWN }));
  check(r.err instanceof NotFoundRefusal, 'widgets tool: an unknown page is refused', String(r.err));
  check(widgetCalls.length === 0, 'widgets tool: no widget read for an unknown page');
}

console.log('\n[#706] NEGATIVE: schemas');
{
  const bad = widgetsTool.inputSchema.safeParse({ page_id: 'not-an-id' });
  check(!bad.success && bad.error.issues.some((i) => i.message === 'Invalid dashboard page ID format (expected UUID)'), 'a malformed page_id is refused with its message');
  check(widgetsTool.inputSchema.safeParse({}).success && widgetsTool.inputSchema.safeParse({ page_id: P_MAIN }).success, 'page_id is optional and a UUID is accepted');
  check(pagesTool.inputSchema.safeParse({}).success, 'the pages tool takes no arguments');
}

if (failures > 0) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll dashboard read tests passed');
