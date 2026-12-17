import { fail } from '../assert.js';
/**
 * tests/dashboards.js
 *
 * DASHBOARD TESTS against the LIVE server: the reads (#706, list_entities types dashboard_page
 * and dashboard_widget), the page writes (#707, manage_dashboards) and the widget and layout
 * writes (#708, manage_dashboards add_widget, update_widget, update_layout, copy_widget,
 * remove_widget).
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

    // ---- #708: widget and layout writes, on the page this test created (deleting it removes them) ----
    console.log("\nmanage_dashboards add_widget...");
    const widgetsOf = async (pageId) => rows(await callTool("list_entities", { type: "dashboard_widget", page_id: pageId }));
    const baseline = (await widgetsOf(newId)).length;
    const added = await callTool("manage_dashboards", { action: "add_widget", page_id: newId, widget_type: "markdown-card", meta: { content: "MCP test widget" } });
    const widgetId = added?.result?.id ?? added?.id;
    if (typeof widgetId !== 'string' || (added?.result?.success ?? added?.success) !== true) {
      fail(`add_widget: expected { id, success }, got ${JSON.stringify(added).slice(0, 160)}`);
      return;
    }
    const afterAdd = await widgetsOf(newId);
    const addedRow = afterAdd.find((w) => w.id === widgetId);
    if (afterAdd.length !== baseline + 1 || !addedRow || addedRow.width !== 4 || addedRow.height !== 2) {
      fail(`add_widget: the widget is not listed with the default size (${JSON.stringify(addedRow)})`);
    } else {
      console.log("  \u2713 added with the default size");
    }

    console.log("\nmanage_dashboards update_widget...");
    await callTool("manage_dashboards", { action: "update_widget", widget_id: widgetId, meta: { content: "MCP test widget changed" } });
    const afterUpdate = (await widgetsOf(newId)).find((w) => w.id === widgetId);
    if (afterUpdate?.meta?.content !== "MCP test widget changed" || afterUpdate?.type !== "markdown-card") {
      fail(`update_widget: meta not replaced or type changed (${JSON.stringify(afterUpdate)})`);
    } else {
      console.log("  \u2713 meta replaced, type kept");
    }

    console.log("\nmanage_dashboards update_layout...");
    await callTool("manage_dashboards", { action: "update_layout", page_id: newId, layout: [{ widget_id: widgetId, x: 1, y: 40, width: 5, height: 3 }] });
    const moved = (await widgetsOf(newId)).find((w) => w.id === widgetId);
    if (!moved || [moved.x, moved.y, moved.width, moved.height].join(',') !== '1,40,5,3') {
      fail(`update_layout: the widget did not move (${JSON.stringify(moved)})`);
    } else {
      console.log("  \u2713 moved and resized");
    }

    console.log("\nmanage_dashboards copy_widget (onto a second page of this test)...");
    const target = await callTool("manage_dashboards", { action: "create_page", name: "MCP test page copy target" });
    const targetId = (target?.result ?? target)?.id;
    if (typeof targetId !== 'string') {
      fail(`create_page (copy target): expected an id, got ${JSON.stringify(target).slice(0, 160)}`);
      return;
    }
    try {
      await callTool("manage_dashboards", { action: "copy_widget", widget_id: widgetId, page_id: targetId });
      const copies = await widgetsOf(targetId);
      if (copies.length !== 1 || copies[0].id === widgetId || copies[0].meta?.content !== "MCP test widget changed") {
        fail(`copy_widget: expected one copy with its own id and the same meta, got ${JSON.stringify(copies).slice(0, 160)}`);
      } else {
        console.log("  \u2713 copied, with its own id and the same meta");
      }
    } finally {
      await callTool("manage_dashboards", { action: "delete_page", page_id: targetId });
    }

    console.log("\nNEGATIVE: unknown ids, a caller widget id, x without y and an overflowing x are refused...");
    const refused = async (label, args, re) => {
      try {
        await callTool("manage_dashboards", args);
        fail(`${label}: expected a refusal`);
      } catch (err) {
        const msg = err.message || String(err);
        if (re.test(msg)) console.log(`  \u2713 ${label}: ${msg.slice(0, 80)}`);
        else fail(`${label}: threw, but not the expected refusal: ${msg.slice(0, 120)}`);
      }
    };
    await refused("add_widget unknown page", { action: "add_widget", page_id: UNKNOWN_PAGE, widget_type: "markdown-card", meta: { content: "x" } }, /not found/i);
    await refused("add_widget caller widget_id", { action: "add_widget", page_id: newId, widget_type: "markdown-card", meta: { content: "x" }, widget_id: widgetId }, /./);
    await refused("add_widget x without y", { action: "add_widget", page_id: newId, widget_type: "net-worth-card", x: 2 }, /x and y/);
    await refused("add_widget x + width over 12", { action: "add_widget", page_id: newId, widget_type: "net-worth-card", x: 10, y: 0 }, /x \+ width must be at most 12/);
    await refused("update_widget unknown widget", { action: "update_widget", widget_id: UNKNOWN_PAGE, meta: {} }, /not found/i);
    await refused("remove_widget unknown widget", { action: "remove_widget", widget_id: UNKNOWN_PAGE }, /not found/i);
    await refused("copy_widget unknown page", { action: "copy_widget", widget_id: widgetId, page_id: UNKNOWN_PAGE }, /not found/i);
    await refused("update_layout widget of another page", { action: "update_layout", page_id: newId, layout: [{ widget_id: UNKNOWN_PAGE, x: 0, y: 0, width: 4, height: 2 }] }, /not found/i);
    if ((await widgetsOf(newId)).length !== baseline + 1) fail("a refused write changed the widgets of the test page");

    console.log("\nmanage_dashboards remove_widget...");
    await callTool("manage_dashboards", { action: "remove_widget", widget_id: widgetId });
    if ((await widgetsOf(newId)).some((w) => w.id === widgetId)) fail("remove_widget: the widget is still listed");
    else console.log("  \u2713 removed");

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
