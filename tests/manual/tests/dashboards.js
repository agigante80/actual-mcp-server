import { fail } from '../assert.js';
/**
 * tests/dashboards.js
 *
 * DASHBOARD TESTS against the LIVE server: the reads (#706, list_entities types dashboard_page
 * and dashboard_widget) and the page writes (#707, manage_dashboards).
 *
 * The write block creates its own page and deletes it again, so it never touches the default page
 * and the budget is left with the pages it had. The last-page refusal is a unit test only: it
 * would need the budget to hold exactly one page.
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
  console.log("\n-- Running DASHBOARD TESTS --");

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

  // ---- #707: page writes, on a page this test creates ----
  console.log("\nmanage_dashboards create_page...");
  const created = await callTool("manage_dashboards", { action: "create_page", name: "MCP test page" });
  const page = created?.result ?? created; // callTool already unwraps { result }
  const newId = page?.id;
  if (typeof newId !== 'string') {
    fail(`create_page: expected an id, got ${JSON.stringify(created).slice(0, 160)}`);
    return;
  }
  // From here the page exists, so every check sits inside the try and the finally removes it.
  try {
    if (page.success !== true) fail(`create_page: expected success true, got ${JSON.stringify(created).slice(0, 160)}`);
    else console.log(`  \u2713 created page ${newId}`);

    const afterCreate = rows(await callTool("list_entities", { type: "dashboard_page" }));
    if (afterCreate.length !== pages.length + 1 || !afterCreate.some((p) => p.id === newId && p.name === "MCP test page")) {
      fail(`create_page: the new page is not listed (${afterCreate.length} pages)`);
    } else {
      console.log("  \u2713 the new page is listed");
    }

    console.log("\nmanage_dashboards rename_page...");
    await callTool("manage_dashboards", { action: "rename_page", page_id: newId, name: "MCP test page renamed" });
    const afterRename = rows(await callTool("list_entities", { type: "dashboard_page" }));
    if (!afterRename.some((p) => p.id === newId && p.name === "MCP test page renamed")) {
      fail("rename_page: the new name is not listed");
    } else {
      console.log("  \u2713 renamed");
    }

    console.log("\nmanage_dashboards reset_page...");
    await callTool("manage_dashboards", { action: "reset_page", page_id: newId });
    const widgets = rows(await callTool("list_entities", { type: "dashboard_widget", page_id: newId }));
    if (!Array.isArray(widgets) || widgets.length < 1) {
      fail(`reset_page: expected the default widgets, got ${JSON.stringify(widgets).slice(0, 120)}`);
    } else {
      console.log(`  \u2713 reset to ${widgets.length} default widget(s)`);
    }

    console.log("\nNEGATIVE: writes on an unknown page are refused, and no ghost page appears...");
    for (const [action, extra] of [["rename_page", { name: "Ghost" }], ["delete_page", {}], ["reset_page", {}]]) {
      try {
        await callTool("manage_dashboards", { action, page_id: UNKNOWN_PAGE, ...extra });
        fail(`${action}: expected a not-found refusal for an unknown page`);
      } catch (err) {
        const msg = err.message || String(err);
        if (/not found/i.test(msg)) console.log(`  \u2713 ${action} refused: ${msg.slice(0, 80)}`);
        else fail(`${action}: threw, but not a not-found refusal: ${msg.slice(0, 120)}`);
      }
    }
    const afterRefusals = rows(await callTool("list_entities", { type: "dashboard_page" }));
    if (afterRefusals.length !== pages.length + 1) fail(`a refused write changed the page count to ${afterRefusals.length}`);

    console.log("\nNEGATIVE: an empty name is refused...");
    try {
      await callTool("manage_dashboards", { action: "create_page", name: "" });
      fail("create_page: expected an empty name to be refused");
    } catch (err) {
      console.log(`  \u2713 empty name refused: ${(err.message || String(err)).slice(0, 80)}`);
    }
  } finally {
    console.log("\nmanage_dashboards delete_page (cleanup)...");
    try {
      await callTool("manage_dashboards", { action: "delete_page", page_id: newId });
      const left = rows(await callTool("list_entities", { type: "dashboard_page" }));
      if (left.some((p) => p.id === newId) || left.length !== pages.length) fail(`delete_page: the test page is still listed (${left.length} pages)`);
      else console.log("  \u2713 deleted, the budget has its original pages again");
    } catch (err) {
      fail(`delete_page cleanup failed: ${err.message || err}`);
    }
  }
}
