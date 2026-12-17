import { fail } from '../assert.js';
/**
 * tests/dashboards.js
 *
 * DASHBOARD READ TESTS against the LIVE server (#706): list_entities types dashboard_page
 * and dashboard_widget.
 *
 * Read only, so there is nothing to clean up. The budget always has at least the default page.
 *
 * Reads from context:  (none)
 * Writes to context:   (none)
 */

/**
 * @param {{ callTool: Function }} client
 * @param {object} context
 */
export async function dashboardTests(client, _context) {
  const { callTool } = client;
  console.log("\n-- Running DASHBOARD READ TESTS --");

  const UNKNOWN_PAGE = '00000000-0000-4000-8000-0000000000ff';
  const rows = (res) => res?.result || res || [];

  console.log("\nlist_entities dashboard_page...");
  const pages = rows(await callTool("list_entities", { type: "dashboard_page" }));
  if (!Array.isArray(pages) || pages.length < 1) {
    fail(`dashboard_page: expected at least one page, got ${JSON.stringify(pages).slice(0, 160)}`);
    return;
  }
  const keys = Object.keys(pages[0]).sort().join(',');
  if (keys !== 'id,name,sort_order') {
    fail(`dashboard_page: a row should carry id, name and sort_order only, got ${keys}`);
  } else {
    console.log(`  ✓ ${pages.length} page(s), rows carry no tombstone`);
  }

  console.log("\nlist_entities dashboard_widget for one page...");
  const own = rows(await callTool("list_entities", { type: "dashboard_widget", page_id: pages[0].id }));
  if (!Array.isArray(own) || own.some((w) => w.dashboard_page_id !== pages[0].id || 'tombstone' in w)) {
    fail(`dashboard_widget with page_id: wrong rows ${JSON.stringify(own).slice(0, 160)}`);
  } else {
    console.log(`  ✓ ${own.length} widget(s) on the first page`);
  }

  console.log("\nlist_entities dashboard_widget for every page...");
  const all = rows(await callTool("list_entities", { type: "dashboard_widget" }));
  if (!Array.isArray(all) || all.length < own.length) {
    fail(`dashboard_widget without page_id: expected at least ${own.length} rows, got ${all?.length}`);
  } else {
    console.log(`  ✓ ${all.length} widget(s) in total`);
  }

  console.log("\nNEGATIVE: dashboard_widget with an unknown page_id...");
  try {
    const res = await callTool("list_entities", { type: "dashboard_widget", page_id: UNKNOWN_PAGE });
    fail(`Expected a not-found refusal, got: ${JSON.stringify(res).slice(0, 120)}`);
  } catch (err) {
    const msg = err.message || String(err);
    if (/not found/i.test(msg) && /type dashboard_page/.test(msg)) {
      console.log(`  ✓ unknown page refused: ${msg.slice(0, 100)}`);
    } else {
      fail(`Threw, but not the expected refusal: ${msg.slice(0, 120)}`);
    }
  }
}
