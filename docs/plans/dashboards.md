# Plan: Dashboards

## Goal

An assistant can read and change the report dashboards of a budget (pages, widgets and their layout) through the compact surface, without the surface growing past 15 tools.

## Done looks like

- `list_entities` lists dashboard pages and the widgets of a page (#706).
- `manage_tags` is merged into `manage_categories` as entity `tag`, and old calls and `MCP_TOOLS` entries that name it keep working (#705).
- `manage_dashboards` creates, renames, deletes and resets pages (#707), and adds, updates, removes, copies and arranges widgets (#708).
- Every input the upstream API would store silently and wrongly (an unknown id, an unknown type, a widget off the grid) is refused with a typed message, and an E2E row reads back that nothing was written.
- The compact surface has exactly 15 tools, and every entry is under the 4,090 byte per-tool ceiling.
- All four tickets ship in ONE release, after a green full dual-transport run with zero residue.

## Fails if

Premortem: it is the end of this phase and it failed badly. What happened?

- **A write left ghosts in a budget.** Upstream creates a row when it is asked to rename or update an id that does not exist, and a wrong id from a model did exactly that. Guard: an existence check inside the same write cycle for every id, with a test that asserts the raw write was not called.
- **A user lost a dashboard they had built.** `reset_page` and `delete_page` have no undo. Guard: both are marked DESTRUCTIVE in the tool text, the last page is refused, and no E2E or gate test touches a page it did not create.
- **`update_layout` ate the settings of a widget.** Guard: the adapter sends only the id and the four numbers; a test compares `meta` and type before and after.
- **The tag merge widened access.** A server restricted to `MCP_TOOLS=manage_tags` suddenly published category writes. Guard: the alias selects the three tag operations only, tested with a refused category call.
- **The merged tool got harder to use.** Guard: the merged text is scored against the current one with the same scorer before the merge.
- **A half of the set shipped alone.** Guard: no release is cut between #706 and #708.

## Expected work

- #706: the two read types, first, because every later ticket reads back through them.
- #705 and #707 in one pull request, so `develop` never has 14 or 16 compact tools.
- #708: the widget and layout actions, last.

## Out of scope

- Importing or exporting a whole dashboard, and reordering pages: the API does not expose them.
- Creating saved custom reports: a `custom-report` widget can only point at a report that exists.
- Modelling `meta` for every widget type: only the fields the app needs to draw the widget are checked.
- Removing the `manage_tags` alias: #682, not before 2027-02-01.
