// tests/unit/dashboard_widgets.test.js
// #708: the five dashboard widget and layout writers. Drives the REAL adapter (addDashboardWidget,
// updateDashboardWidget, removeDashboardWidget, copyDashboardWidget, updateDashboardLayout) with RAW
// api stubs installed before the adapter import and the session disarmed, so every refusal is the
// adapter's own work and must leave the raw write uncalled, plus the five legacy tools and the
// shared rules of src/lib/schemas/dashboards.ts on top of it.
//
// Run via: npm run test:unit-js
// Or: node tests/unit/dashboard_widgets.test.js

process.env.ACTUAL_SERVER_URL     = process.env.ACTUAL_SERVER_URL     ?? 'http://localhost:5006';
process.env.ACTUAL_BUDGET_SYNC_ID = process.env.ACTUAL_BUDGET_SYNC_ID ?? '00000000-0000-0000-0000-000000000000';
process.env.ACTUAL_PASSWORD       = process.env.ACTUAL_PASSWORD       ?? 'stub-password-for-unit-test';

let failures = 0;
const pass = (label) => console.log(`  ok: ${label}`);
const fail = (label, d = '') => { console.error(`  FAIL: ${label}${d ? ' (' + d + ')' : ''}`); failures++; };
const check = (cond, label, d = '') => cond ? pass(label) : fail(label, d);

const P_ONE = '60000000-0000-4000-8000-000000000001';
const P_TWO = '60000000-0000-4000-8000-000000000002';
const P_UNKNOWN = '60000000-0000-4000-8000-0000000000ff';
const W_ONE = '70000000-0000-4000-8000-000000000001'; // on P_ONE
const W_TWO = '70000000-0000-4000-8000-000000000002'; // on P_ONE
const W_OTHER = '70000000-0000-4000-8000-000000000003'; // on P_TWO
const W_MD = '70000000-0000-4000-8000-000000000004'; // markdown-card on P_ONE
const W_CR = '70000000-0000-4000-8000-000000000005'; // custom-report on P_ONE
const W_UNKNOWN = '70000000-0000-4000-8000-0000000000ff';
const REPORT = '80000000-0000-4000-8000-000000000001';
const OTHER_REPORT = '80000000-0000-4000-8000-000000000002';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let pages = [];
let widgets = [];
let reports = [];
let calls = [];
let failNextWrite = false;
let witness; // set once the adapter is loaded; proves guard reads and the write share one drain
const reads = new Set(); // which guards read during the operation under test
// Every schema refusal as 'path: message', so a negative proves which field was refused and why.
const why = (schema, v) => {
  const p = schema.safeParse(v);
  return p.success ? '' : p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' | ');
};
// A retry would make a second raw call, which succeeds: one call and an error prove there is none.
const raw = (...call) => {
  calls.push(call);
  witness.noteWrite();
  if (failNextWrite) { failNextWrite = false; throw new Error('network down'); }
};
const noteRead = (name) => { witness.noteRead(); reads.add(name); };
const apiMod = await import('@actual-app/api');
const apiDefault = (apiMod.default || apiMod);
apiDefault.sync = async () => {};
apiDefault.getDashboardPages = async () => { noteRead('pages'); return pages.map((p) => ({ ...p })); };
apiDefault.getDashboardWidgets = async (pageId) => { noteRead('widgets'); return widgets.filter((w) => pageId === undefined || w.dashboard_page_id === pageId).map((w) => ({ ...w })); };
// Applies the query's own table and id filter, so a guard that drops or mis-keys the filter is caught.
apiDefault.runQuery = async (query) => {
  noteRead('report');
  const { table, filterExpressions } = query.serialize();
  if (table !== 'custom_reports') return { data: [] };
  return { data: reports.map((id) => ({ id })).filter((row) => filterExpressions.every((f) => Object.entries(f).every(([k, v]) => row[k] === v))) };
};
apiDefault.addDashboardWidget = async (w) => { raw('add', w); };
apiDefault.updateDashboardWidget = async (w) => { raw('update', w); };
apiDefault.removeDashboardWidget = async (id) => { raw('remove', id); };
apiDefault.copyDashboardWidget = async (id, page) => { raw('copy', id, page); };
apiDefault.updateDashboard = async (rows) => { raw('layout', rows); };

const adapterMod = await import('../../dist/src/lib/actual-adapter.js');
adapterMod._setSkipApiInitForTests(true);
const adapter = adapterMod.default;
const { makeCycleWitness } = await import('./helpers/write-cycle.mjs');
witness = makeCycleWitness(adapterMod);
const { NotFoundRefusal, ConflictRefusal, isPreflightRefusal } = await import('../../dist/src/lib/errors.js');
const dash = await import('../../dist/src/lib/schemas/dashboards.js');
const tools = {};
for (const n of ['widgets_add', 'widgets_update', 'widgets_remove', 'widgets_copy', 'layout_update']) tools[n] = (await import(`../../dist/src/tools/dashboard_${n}.js`)).default;

const setup = () => {
  pages = [P_ONE, P_TWO].map((id, i) => ({ id, name: `Page ${i}`, sort_order: i, tombstone: false }));
  widgets = [
    { id: W_ONE, dashboard_page_id: P_ONE, type: 'net-worth-card', width: 4, height: 2, x: 0, y: 0, meta: null, tombstone: false },
    { id: W_TWO, dashboard_page_id: P_ONE, type: 'cash-flow-card', width: 4, height: 2, x: 4, y: 0, meta: { name: 'Flow' }, tombstone: false },
    { id: W_OTHER, dashboard_page_id: P_TWO, type: 'spending-card', width: 4, height: 2, x: 0, y: 0, meta: null, tombstone: false },
    { id: W_MD, dashboard_page_id: P_ONE, type: 'markdown-card', width: 4, height: 2, x: 8, y: 0, meta: { content: 'hi' }, tombstone: false },
    { id: W_CR, dashboard_page_id: P_ONE, type: 'custom-report', width: 4, height: 2, x: 0, y: 2, meta: { id: REPORT }, tombstone: false },
  ];
  reports = [REPORT];
  calls = [];
};
const attempt = async (fn) => { try { return { value: await fn(), err: null }; } catch (err) { return { value: null, err }; } };
const refused = (r, Cls, text) => r.err instanceof Cls && isPreflightRefusal(r.err) && (text === undefined || r.err.message.includes(text));

console.log('\n[#708] add_widget');
{
  setup();
  const id = await adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'net-worth-card' });
  check(UUID_RE.test(id), 'returns a generated uuid', String(id));
  const w = calls[0]?.[1];
  check(calls.length === 1 && calls[0][0] === 'add' && w.id === id, 'the raw add got the generated id', JSON.stringify(calls));
  check(w.dashboard_page_id === P_ONE && w.type === 'net-worth-card', 'page and type are passed', JSON.stringify(w));
  check(!('x' in w) && !('y' in w), 'x and y KEYS are absent when not given (upstream then places it at the end)', JSON.stringify(w));
  check(w.width === 4 && w.height === 2, 'default size 4 x 2', JSON.stringify(w));
  check(!('meta' in w), 'no meta key when none is given', JSON.stringify(w));

  setup();
  await adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'sankey-card' });
  check(calls[0][1].height === 3 && calls[0][1].width === 4, 'a sankey-card defaults to height 3', JSON.stringify(calls[0][1]));

  setup();
  await adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'markdown-card', meta: { content: 'x', text_align: 'center' }, x: 2, y: 5, width: 6, height: 3 });
  const w2 = calls[0][1];
  check(w2.x === 2 && w2.y === 5 && w2.width === 6 && w2.height === 3, 'an explicit position and size are passed', JSON.stringify(w2));
  check(w2.meta?.content === 'x' && w2.meta.text_align === 'center', 'meta is passed', JSON.stringify(w2));

  setup();
  const a = await adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'cash-flow-card' });
  const b = await adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'cash-flow-card' });
  check(a !== b, 'two calls generate two ids');

  setup();
  const res = await tools.widgets_add.call({ page_id: P_ONE, widget_type: 'markdown-card', meta: { content: 'x' } });
  check(res?.result?.success === true && UUID_RE.test(res.result.id), 'tool: { result: { id, success } }', JSON.stringify(res));

  setup();
  await adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'custom-report', meta: { id: REPORT } });
  check(calls.length === 1, 'a custom-report that names a saved report is added');
}

console.log('\n[#708] NEGATIVE add_widget');
{
  setup();
  let r = await attempt(() => adapter.addDashboardWidget({ page_id: P_UNKNOWN, widget_type: 'net-worth-card' }));
  check(refused(r, NotFoundRefusal, `Dashboard page "${P_UNKNOWN}" not found`), 'an unknown page is refused, naming it', r.err?.message);
  check(calls.length === 0, 'unknown page: the raw add is never made', JSON.stringify(calls));

  setup();
  reports = [OTHER_REPORT]; // another saved report must not satisfy the check
  r = await attempt(() => adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'custom-report', meta: { id: REPORT } }));
  check(refused(r, NotFoundRefusal, `Custom report "${REPORT}" not found. Copy the id from an existing custom-report widget`), 'a custom-report naming no saved report is refused', r.err?.message);
  check(calls.length === 0, 'unknown report: the raw add is never made', JSON.stringify(calls));

  setup();
  const t = tools.widgets_add.inputSchema;
  const ok = { page_id: P_ONE, widget_type: 'net-worth-card' };
  check(t.safeParse(ok).success, 'the base input is valid');
  const msg = (v) => { const p = t.safeParse(v); return p.success ? null : p.error.issues.map((i) => i.message).join(' | '); };
  check(why(t, { ...ok, widget_id: W_ONE }) === ': Unrecognized key: "widget_id"', 'a caller supplied widget_id is refused (upstream would overwrite)', String(msg({ ...ok, widget_id: W_ONE })));
  check(why(t, { ...ok, widget_type: 'bogus-card' }).startsWith('widget_type: Invalid option'), 'an unknown type is refused');
  check(msg({ ...ok, x: 1 })?.includes('give both, or neither'), 'x without y is refused', String(msg({ ...ok, x: 1 })));
  check(msg({ ...ok, y: 1 })?.includes('give both, or neither'), 'y without x is refused');
  check(t.safeParse({ ...ok, x: 0, y: 0 }).success, 'x and y together are accepted');
  check(msg({ ...ok, x: 9, y: 0 })?.includes('x + width must be at most 12'), 'x 9 with the omitted width (4) overflows the grid', String(msg({ ...ok, x: 9, y: 0 })));
  check(t.safeParse({ ...ok, x: 8, y: 0 }).success, 'x 8 with the omitted width (4) fits exactly');
  check(msg({ ...ok, x: 8, y: 0, width: 5 })?.includes('x + width must be at most 12'), 'x 8 with width 5 overflows');
  check(why(t, { ...ok, x: 12, y: 0 }).includes('x: x must be an integer from 0 to 11'), 'x 12 is out of range');
  check(why(t, { ...ok, x: -1, y: 0 }) === 'x: x must be an integer from 0 to 11', 'x -1 is out of range');
  check(why(t, { ...ok, x: 0, y: 1001 }) === 'y: y must be an integer from 0 to 1000', 'y 1001 is out of range');
  check(why(t, { ...ok, width: 0 }) === 'width: width must be an integer from 1 to 12' && why(t, { ...ok, width: 13 }) === 'width: width must be an integer from 1 to 12', 'width 0 and 13 are out of range');
  check(why(t, { ...ok, height: 0 }) === 'height: height must be an integer from 1 to 100' && why(t, { ...ok, height: 101 }) === 'height: height must be an integer from 1 to 100', 'height 0 and 101 are out of range');
  check(why(t, { ...ok, width: 1.5 }) === 'width: width must be an integer from 1 to 12', 'a fractional width is refused');
  check(msg({ ...ok, widget_type: 'markdown-card' })?.includes('meta.content is required for markdown-card'), 'markdown-card without meta is refused', String(msg({ ...ok, widget_type: 'markdown-card' })));
  check(msg({ ...ok, widget_type: 'markdown-card', meta: {} })?.includes('meta.content is required for markdown-card'), 'markdown-card with empty meta is refused');
  check(msg({ ...ok, widget_type: 'markdown-card', meta: null })?.includes('meta.content is required'), 'markdown-card with null meta is refused');
  check(msg({ ...ok, widget_type: 'markdown-card', meta: { content: 5 } })?.includes('meta.content must be a string'), 'markdown-card content must be a string');
  check(msg({ ...ok, widget_type: 'markdown-card', meta: { content: 'a', text_align: 'justify' } })?.includes('left, right or center'), 'text_align outside left, right, center is refused');
  check(msg({ ...ok, widget_type: 'custom-report' })?.includes('meta.id is required for custom-report'), 'custom-report without meta is refused');
  check(msg({ ...ok, widget_type: 'custom-report', meta: { id: 'nope' } })?.includes('meta.id must be the UUID'), 'custom-report with a non-uuid id is refused');
  check(t.safeParse({ ...ok, widget_type: 'custom-report', meta: { id: REPORT } }).success, 'custom-report with a uuid id passes the schema (the adapter checks it exists)');
  check(msg({ ...ok, widget_type: 'summary-card', meta: { content: '{not json' } })?.includes('parses as JSON'), 'summary-card content that is not JSON is refused');
  check(t.safeParse({ ...ok, widget_type: 'summary-card', meta: { name: 'Total' } }).success, 'summary-card without content passes (the app uses a sum)');
  for (const type of ['sum', 'avgPerMonth', 'avgPerYear', 'avgPerTransact', 'percentage']) {
    check(msg({ ...ok, widget_type: 'summary-card', meta: { content: JSON.stringify({ type }) } }) === null, `summary-card content of type ${type} passes`);
  }
  for (const content of ['null', '{}', '[]', '5', '"sum"', '{"type":"median"}']) {
    check(msg({ ...ok, widget_type: 'summary-card', meta: { content } })?.includes('must be a JSON object whose type is one of sum, avgPerMonth, avgPerYear, avgPerTransact, percentage'), `summary-card content ${content} is refused (the app cannot draw it)`);
  }
  const circular = {}; circular.self = circular;
  check(dash.metaProblem('net-worth-card', circular) === 'meta must be plain JSON', 'a meta that cannot be serialised is refused');
  check(t.safeParse({ ...ok, widget_type: 'net-worth-card', meta: { anything: [1, 2], nested: { a: 1 } } }).success, 'other types pass any meta keys through');
  check(msg({ ...ok, meta: [1] })?.includes('meta must be a JSON object'), 'an array meta is refused');
  check(msg({ ...ok, meta: 'text' })?.includes('meta must be a JSON object'), 'a string meta is refused');
}

console.log('\n[#708] meta size and depth bounds');
{
  const ok = { page_id: P_ONE, widget_type: 'net-worth-card' };
  const t = tools.widgets_add.inputSchema;
  const sized = (bytes) => ({ s: 'x'.repeat(bytes - JSON.stringify({ s: '' }).length) });
  check(Buffer.byteLength(JSON.stringify(sized(20000))) === 20000, 'helper builds exactly 20000 bytes');
  check(t.safeParse({ ...ok, meta: sized(20000) }).success, 'meta of exactly 20000 bytes is accepted');
  const over = t.safeParse({ ...ok, meta: sized(20001) });
  check(!over.success && over.error.issues[0].message === 'meta must be at most 20000 bytes when serialised', 'meta of 20001 bytes is refused', over.success ? '' : over.error.issues[0].message);
  const nest = (levels) => { let o = { v: 1 }; for (let i = 1; i < levels; i++) o = { n: o }; return o; };
  check(t.safeParse({ ...ok, meta: nest(10) }).success, 'meta 10 levels deep is accepted');
  const deep = t.safeParse({ ...ok, meta: nest(11) });
  check(!deep.success && deep.error.issues[0].message === 'meta must be at most 10 levels deep', 'meta 11 levels deep is refused', deep.success ? '' : deep.error.issues[0].message);
  check(dash.metaProblem(undefined, nest(11)) === 'meta must be at most 10 levels deep', 'the generic checks run with no type');
  check(dash.metaProblem(undefined, null) === null && dash.metaProblem('net-worth-card', undefined) === null, 'no meta is fine for a type that needs none');
  check(dash.metaProblem(undefined, { content: 5 }) === null, 'with no type the type rules are not applied');
}

console.log('\n[#708] update_widget');
{
  setup();
  await adapter.updateDashboardWidget(W_TWO, { name: 'New' });
  check(calls.length === 1 && calls[0][0] === 'update', 'one raw update', JSON.stringify(calls));
  check(JSON.stringify(Object.keys(calls[0][1]).sort()) === JSON.stringify(['id', 'meta']), 'only id and meta are sent (type, page, position, size cannot change)', JSON.stringify(calls[0][1]));
  check(calls[0][1].id === W_TWO && calls[0][1].meta.name === 'New', 'the id and meta are right');
  setup();
  await adapter.updateDashboardWidget(W_TWO, null);
  check(calls.length === 1 && calls[0][1].meta === null, 'null clears the meta');
  setup();
  await adapter.updateDashboardWidget(W_MD, { content: 'new', text_align: 'right' });
  check(calls.length === 1, 'a valid markdown meta is accepted');
  setup();
  const res = await tools.widgets_update.call({ widget_id: W_TWO, meta: { a: 1 } });
  check(res?.result?.success === true, 'tool: { result: { success } }', JSON.stringify(res));
}

console.log('\n[#708] NEGATIVE update_widget');
{
  setup();
  let r = await attempt(() => adapter.updateDashboardWidget(W_UNKNOWN, { a: 1 }));
  check(refused(r, NotFoundRefusal, `Dashboard widget "${W_UNKNOWN}" not found`), 'an unknown widget is refused (upstream would create a ghost row)', r.err?.message);
  check(calls.length === 0, 'unknown widget: the raw update is never made', JSON.stringify(calls));

  for (const [label, id, meta, text] of [
    ['markdown without content', W_MD, {}, 'meta.content is required for markdown-card'],
    ['markdown null meta', W_MD, null, 'meta.content is required for markdown-card'],
    ['markdown bad content', W_MD, { content: 1 }, 'meta.content must be a string'],
    ['markdown bad align', W_MD, { content: 'a', text_align: 'x' }, 'left, right or center'],
    ['custom-report null meta', W_CR, null, 'meta.id is required for custom-report'],
    ['custom-report bad id', W_CR, { id: 'x' }, 'meta.id must be the UUID'],
    ['array meta', W_ONE, [1], 'meta must be a JSON object'],
    ['oversize meta', W_ONE, { s: 'x'.repeat(20000) }, 'meta must be at most 20000 bytes when serialised'],
  ]) {
    setup();
    r = await attempt(() => adapter.updateDashboardWidget(id, meta));
    check(refused(r, ConflictRefusal, text), `${label}: refused with the stored type's rule`, r.err?.message);
    check(calls.length === 0, `${label}: the raw update is never made`, JSON.stringify(calls));
  }
  setup();
  reports = [OTHER_REPORT]; // another saved report must not satisfy the check
  r = await attempt(() => adapter.updateDashboardWidget(W_CR, { id: REPORT }));
  check(refused(r, NotFoundRefusal, 'Custom report'), 'a custom-report widget pointed at no saved report is refused', r.err?.message);
  check(calls.length === 0, 'unknown report: the raw update is never made');

  // The same words from both entrances.
  const fromSchema = tools.widgets_add.inputSchema.safeParse({ page_id: P_ONE, widget_type: 'markdown-card', meta: { content: 3 } });
  setup();
  r = await attempt(() => adapter.updateDashboardWidget(W_MD, { content: 3 }));
  check(!fromSchema.success && fromSchema.error.issues[0].message === r.err?.message, 'add_widget and update_widget refuse a bad meta in the same words', r.err?.message);

  check(why(tools.widgets_update.inputSchema, { widget_id: W_ONE }).startsWith('meta: Invalid input'), 'schema: meta is required (null clears)');
  check(why(tools.widgets_update.inputSchema, { widget_id: W_ONE, meta: undefined }) === 'meta: meta is required; send null to clear it', 'schema: an undefined meta is refused and names null', why(tools.widgets_update.inputSchema, { widget_id: W_ONE, meta: undefined }));
  check(tools.widgets_update.inputSchema.safeParse({ widget_id: W_ONE, meta: null }).success, 'schema: null meta is accepted');
  check(why(tools.widgets_update.inputSchema, { widget_id: W_ONE, meta: {}, type: 'x' }).startsWith(': Unrecognized key: "type"'), 'schema: a type key is refused');
  check(why(tools.widgets_update.inputSchema, { widget_id: 'nope', meta: {} }).startsWith('widget_id: Invalid dashboard widget ID format'), 'schema: a malformed widget_id is refused');
}

console.log('\n[#708] remove_widget');
{
  setup();
  await adapter.removeDashboardWidget(W_TWO);
  check(calls.length === 1 && calls[0].join('|') === ['remove', W_TWO].join('|'), 'the raw remove got the id', JSON.stringify(calls));
  setup();
  const res = await tools.widgets_remove.call({ widget_id: W_TWO });
  check(res?.result?.success === true, 'tool: { result: { success } }');
  setup();
  const r = await attempt(() => adapter.removeDashboardWidget(W_UNKNOWN));
  check(refused(r, NotFoundRefusal, `Dashboard widget "${W_UNKNOWN}" not found`), 'NEGATIVE: an unknown widget is refused (upstream is silent)', r.err?.message);
  check(calls.length === 0, 'NEGATIVE: the raw remove is never made');
  check(why(tools.widgets_remove.inputSchema, {}).startsWith('widget_id: Invalid input'), 'NEGATIVE: widget_id is required');
}

console.log('\n[#708] copy_widget');
{
  setup();
  await adapter.copyDashboardWidget(W_TWO, P_TWO);
  check(calls.length === 1 && calls[0].join('|') === ['copy', W_TWO, P_TWO].join('|'), 'the raw copy got widget and target page', JSON.stringify(calls));
  setup();
  await adapter.copyDashboardWidget(W_TWO, P_ONE);
  check(calls.length === 1, 'a copy onto the widget\'s own page is allowed');
  setup();
  const res = await tools.widgets_copy.call({ widget_id: W_TWO, page_id: P_TWO });
  check(res?.result?.success === true, 'tool: { result: { success } }');
  setup();
  let r = await attempt(() => adapter.copyDashboardWidget(W_UNKNOWN, P_ONE));
  check(refused(r, NotFoundRefusal, `Dashboard widget "${W_UNKNOWN}" not found`), 'NEGATIVE: an unknown widget is refused', r.err?.message);
  check(calls.length === 0, 'NEGATIVE: unknown widget: no raw copy');
  setup();
  r = await attempt(() => adapter.copyDashboardWidget(W_TWO, P_UNKNOWN));
  check(refused(r, NotFoundRefusal, `Dashboard page "${P_UNKNOWN}" not found`), 'NEGATIVE: an unknown target page is refused (upstream would leave an orphan)', r.err?.message);
  check(calls.length === 0, 'NEGATIVE: unknown page: no raw copy');
  check(why(tools.widgets_copy.inputSchema, { widget_id: W_ONE }).startsWith('page_id: Invalid input'), 'NEGATIVE: page_id is required');
}

console.log('\n[#708] update_layout');
{
  setup();
  const entry = { widget_id: W_ONE, x: 4, y: 3, width: 6, height: 4 };
  await adapter.updateDashboardLayout(P_ONE, [entry, { widget_id: W_TWO, x: 0, y: 6, width: 12, height: 1 }]);
  check(calls.length === 1 && calls[0][0] === 'layout', 'one raw layout update', JSON.stringify(calls));
  const rows = calls[0][1];
  check(rows.length === 2 && rows.every((row) => JSON.stringify(Object.keys(row).sort()) === JSON.stringify(['height', 'id', 'width', 'x', 'y'])), 'ONLY id, x, y, width, height are sent per row (never type or meta)', JSON.stringify(rows));
  check(rows[0].id === W_ONE && rows[0].x === 4 && rows[0].y === 3 && rows[0].width === 6 && rows[0].height === 4, 'the numbers are right', JSON.stringify(rows[0]));
  setup();
  const res = await tools.layout_update.call({ page_id: P_ONE, layout: [entry] });
  check(res?.result?.success === true, 'tool: { result: { success } }');
}

console.log('\n[#708] NEGATIVE update_layout');
{
  setup();
  let r = await attempt(() => adapter.updateDashboardLayout(P_UNKNOWN, [{ widget_id: W_ONE, x: 0, y: 0, width: 4, height: 2 }]));
  check(refused(r, NotFoundRefusal, `Dashboard page "${P_UNKNOWN}" not found`), 'an unknown page is refused', r.err?.message);
  check(calls.length === 0, 'unknown page: no raw write');

  setup();
  r = await attempt(() => adapter.updateDashboardLayout(P_ONE, [{ widget_id: W_UNKNOWN, x: 0, y: 0, width: 4, height: 2 }]));
  check(refused(r, NotFoundRefusal, `Dashboard widget "${W_UNKNOWN}" not found`), 'an unknown widget is refused (upstream would create a ghost row)', r.err?.message);
  check(r.err?.message.includes(`It is not on page ${P_ONE}. Nothing was written.`), 'the message says nothing was written', r.err?.message);
  check(calls.length === 0, 'unknown widget: no raw write');

  setup();
  r = await attempt(() => adapter.updateDashboardLayout(P_ONE, [
    { widget_id: W_ONE, x: 0, y: 0, width: 4, height: 2 },
    { widget_id: W_OTHER, x: 0, y: 0, width: 4, height: 2 },
  ]));
  check(refused(r, NotFoundRefusal, `Dashboard widget "${W_OTHER}" not found`), 'a widget of ANOTHER page is refused', r.err?.message);
  check(calls.length === 0, 'widget not on page: the valid entry is not written either (all or nothing)', JSON.stringify(calls));

  const t = tools.layout_update.inputSchema;
  const good = { widget_id: W_ONE, x: 0, y: 0, width: 4, height: 2 };
  const msg = (layout) => { const p = t.safeParse({ page_id: P_ONE, layout }); return p.success ? null : p.error.issues.map((i) => i.message).join(' | '); };
  check(why(t, { page_id: P_ONE, layout: [] }) === 'layout: layout needs at least one entry', 'an empty layout is refused');
  check(why(t, { page_id: P_ONE, layout: Array.from({ length: 101 }, (_, i) => ({ ...good, widget_id: `70000000-0000-4000-8000-${String(i).padStart(12, '0')}` })) }) === 'layout: layout takes at most 100 entries', '101 entries are refused');
  check(msg(Array.from({ length: 100 }, (_, i) => ({ ...good, widget_id: `70000000-0000-4000-8000-${String(i).padStart(12, '0')}` }))) === null, '100 entries are accepted');
  check(msg([good, good])?.includes(`widget_id "${W_ONE}" is listed twice`), 'a widget listed twice is refused', String(msg([good, good])));
  for (const key of ['widget_id', 'x', 'y', 'width', 'height']) {
    const { [key]: _drop, ...rest } = good;
    check(why(t, { page_id: P_ONE, layout: [rest] }).startsWith(`layout.0.${key}: Invalid input`), `an entry without ${key} is refused (only the four numbers and the id, all required)`);
  }
  check(why(t, { page_id: P_ONE, layout: [{ ...good, type: 'markdown-card' }] }) === 'layout.0: Unrecognized key: "type"', 'an entry with a type key is refused (strict)');
  check(why(t, { page_id: P_ONE, layout: [{ ...good, meta: { a: 1 } }] }) === 'layout.0: Unrecognized key: "meta"', 'an entry with a meta key is refused (strict)');
  check(msg([{ ...good, x: 9 }])?.includes('x + width must be at most 12'), 'x + width over 12 is refused');
  check(msg([{ ...good, x: 8 }]) === null, 'x 8 + width 4 fits exactly');
  for (const [key, value, range] of [['x', 12, '0 to 11'], ['y', -1, '0 to 1000'], ['width', 0, '1 to 12'], ['height', 0, '1 to 100']]) {
    check(why(t, { page_id: P_ONE, layout: [{ ...good, [key]: value }] }).includes(`layout.0.${key}: ${key} must be an integer from ${range}`), `${key} ${value} is out of range`);
  }
  check(why(t, { page_id: P_ONE, layout: [{ ...good, widget_id: 'nope' }] }).startsWith('layout.0.widget_id: Invalid dashboard widget ID format'), 'a malformed widget_id is refused');
  check(why(t, { layout: [good] }).startsWith('page_id: Invalid input'), 'page_id is required');
}

console.log('\n[#708] guard reads and the write share ONE write-queue drain');
for (const [op, run, guards] of [
  ['add', () => adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'custom-report', meta: { id: REPORT } }), ['pages', 'report']],
  ['update', () => adapter.updateDashboardWidget(W_CR, { id: REPORT }), ['report', 'widgets']],
  ['remove', () => adapter.removeDashboardWidget(W_TWO), ['widgets']],
  ['copy', () => adapter.copyDashboardWidget(W_TWO, P_TWO), ['pages', 'widgets']],
  ['layout', () => adapter.updateDashboardLayout(P_ONE, [{ widget_id: W_ONE, x: 0, y: 0, width: 4, height: 2 }]), ['pages', 'widgets']],
]) {
  setup();
  reports = [REPORT];
  reads.clear();
  witness.reset();
  const r = await attempt(run);
  check(!r.err && witness.sharedOneCycle(), `${op}: read and write in one drain`, `${witness.describe()} ${r.err?.message ?? ''}`);
  check([...reads].sort().join() === guards.join(), `${op}: every guard read`, [...reads].join());
}

console.log('\n[#708] NEGATIVE: a failed write is not retried');
for (const [op, run] of [
  ['add', () => adapter.addDashboardWidget({ page_id: P_ONE, widget_type: 'net-worth-card' })],
  ['update', () => adapter.updateDashboardWidget(W_TWO, { name: 'New' })],
  ['remove', () => adapter.removeDashboardWidget(W_TWO)],
  ['copy', () => adapter.copyDashboardWidget(W_TWO, P_TWO)],
  ['layout', () => adapter.updateDashboardLayout(P_ONE, [{ widget_id: W_ONE, x: 0, y: 0, width: 4, height: 2 }])],
]) {
  setup();
  failNextWrite = true;
  const r = await attempt(run);
  check(/network down/.test(r.err?.message ?? ''), `${op}: the failure reaches the caller`, String(r.err));
  check(calls.length === 1 && calls[0][0] === op, `${op}: exactly one raw call`, JSON.stringify(calls));
}

if (failures > 0) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll dashboard widget tests passed');
