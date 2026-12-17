import { z } from 'zod';
import { CommonSchemas } from '../../lib/schemas/common.js';
import { checkAddWidget, gridHeight, gridWidth, gridX, gridY, layoutSchema, metaProblem, metaSchema, widgetTypeSchema } from '../../lib/schemas/dashboards.js';
import { asFields, issue, needs, strict, strictDeep } from '../refine.js';
import { FULL_SURFACE } from '../types.js';
import type { CompactActionRow, CompactToolSpec, DescriptionContext } from '../types.js';

/**
 * manage_dashboards (#707, #708): the compact front for the dashboard PAGE writers (#707) and the
 * WIDGET and layout writers (#708). Selector `action` is required. Nothing here imports the adapter.
 * The whole published entry must stay under the per-tool ceiling (4,090 bytes) with nine actions.
 *
 * Mapping: create_page -> actual_dashboard_pages_create, rename_page -> _rename,
 * delete_page -> _delete, reset_page -> _reset, add_widget -> actual_dashboard_widgets_add,
 * update_widget -> _update, remove_widget -> _remove, copy_widget -> _copy, update_layout ->
 * actual_dashboard_layout_update. Every row passes its fields through flat; the compact and legacy
 * keys are the same, so there is no rename.
 *
 * Keys are `page_id` and `widget_id`, never a plain `id`: one tool with two kinds of id names them.
 * A caller never supplies a new widget's id (upstream silently overwrites an existing one), so
 * add_widget refuses `widget_id` as an unknown key for the action. Shared keys are ONE light optional schema object each, so the
 * published schema keeps them typed; the strict formats and required-ness are the per-row refines.
 * WRITE tool: `nullAsAbsent` is NOT set.
 */

const page_id = z.string().optional().describe('Dashboard page id, from list_entities type dashboard_page.');
const name = z.string().optional().describe('Page name, 1 to 255 characters.');

const widget_id = z.string().optional().describe('Widget id, from list_entities type dashboard_widget.');
const widget_type = widgetTypeSchema.optional().describe('Widget type, for add_widget.');
const meta = metaSchema.optional();
const x = z.number().optional().describe('Column 0 to 11; give x and y together.');
const y = z.number().optional().describe('Row; give x and y together.');
const width = z.number().optional().describe('Columns 1 to 12; default 4.');
const height = z.number().optional().describe('Rows; default 2, sankey-card 3.');
const layout = z
  .array(z.looseObject({ widget_id: z.string(), x: z.number(), y: z.number(), width: z.number(), height: z.number() }))
  .optional()
  .describe('1 to 100 entries, all five keys each.');

const REAL: Readonly<Record<string, z.ZodType>> = {
  page_id: CommonSchemas.dashboardPageId,
  name: CommonSchemas.name,
  widget_id: CommonSchemas.dashboardWidgetId,
  widget_type: widgetTypeSchema,
  x: gridX,
  y: gridY,
  width: gridWidth,
  height: gridHeight,
};

type V = Record<string, unknown>;

const createFields = asFields(
  z.object({ name }).superRefine((value, ctx) => {
    needs('create_page', ctx, value as V, ['name']);
    strict(ctx, value as V, REAL);
  }),
);
const renameFields = asFields(
  z.object({ page_id, name }).superRefine((value, ctx) => {
    needs('rename_page', ctx, value as V, ['page_id', 'name']);
    strict(ctx, value as V, REAL);
  }),
);
const pageOnlyFields = (action: string) =>
  asFields(
    z.object({ page_id }).superRefine((value, ctx) => {
      needs(action, ctx, value as V, ['page_id']);
      strict(ctx, value as V, REAL);
    }),
  );

const addFields = asFields(
  z.object({ page_id, widget_type, meta, x, y, width, height }).superRefine((value, ctx) => {
    needs('add_widget', ctx, value as V, ['page_id', 'widget_type']);
    strict(ctx, value as V, REAL);
    checkAddWidget(value as V, ctx);
  }),
);
const updateWidgetFields = asFields(
  z.object({ widget_id, meta }).superRefine((value, ctx) => {
    needs('update_widget', ctx, value as V, ['widget_id', 'meta']);
    strict(ctx, value as V, REAL);
    // The widget's own type is not known here; the adapter applies its rules to the stored type.
    const problem = metaProblem(undefined, (value as V).meta);
    if ((value as V).meta !== undefined && problem) issue(ctx, 'meta', problem);
  }),
);
const removeFields = asFields(
  z.object({ widget_id }).superRefine((value, ctx) => {
    needs('remove_widget', ctx, value as V, ['widget_id']);
    strict(ctx, value as V, REAL);
  }),
);
const copyFields = asFields(
  z.object({ widget_id, page_id }).superRefine((value, ctx) => {
    needs('copy_widget', ctx, value as V, ['widget_id', 'page_id']);
    strict(ctx, value as V, REAL);
  }),
);
const layoutFields = asFields(
  z.object({ page_id, layout }).superRefine((value, ctx) => {
    needs('update_layout', ctx, value as V, ['page_id', 'layout']);
    strict(ctx, value as V, REAL);
    strictDeep(ctx, value as V, { layout: layoutSchema });
  }),
);

/** Names list_entities only when the same surface publishes it (#770); the nine actions share one toolset. */
function describe(ctx: DescriptionContext): string {
  return (
    'Change dashboards: pages, widgets and layout; pick one `action`. Writes. ' +
    (ctx.hasTool('list_entities') ? 'To read them use list_entities with type dashboard_page or dashboard_widget. ' : '') +
    'Other fields are refused. ' +
    'create_page: name. rename_page: page_id, name. ' +
    'delete_page: page_id; DESTRUCTIVE: its widgets go too; the only page is refused. ' +
    'reset_page: page_id; DESTRUCTIVE: widgets replaced by the 12 defaults. ' +
    'add_widget: page_id, widget_type, optional meta, x with y (or neither: end of page), width (4), height (2, sankey-card 3); 12 columns; id generated; markdown-card needs meta.content, custom-report meta.id; meta at most 20000 bytes, 10 levels. ' +
    'update_widget: widget_id, meta (replaces it whole; null clears if no key needed). ' +
    'remove_widget: widget_id; DESTRUCTIVE. ' +
    'copy_widget: widget_id, page_id (target); copy goes last; not idempotent. ' +
    'update_layout: page_id, layout of widget_id, x, y, width, height (all five), x + width at most 12; every widget must be on the page. ' +
    'Unknown ids are refused. ' +
    'Returns { result: { id, success: true } } (create_page, add_widget), { result: { success: true } } (others).'
  );
}

export const manageDashboards: CompactToolSpec = {
  name: 'manage_dashboards',
  domain: 'Changing data',
  summary: 'Create, rename, delete or reset dashboard pages; add, change, remove or copy widgets; set the layout.',
  examplePrompt: 'Add a dashboard page called Yearly overview.',
  description: describe(FULL_SURFACE),
  describeFor: describe,
  selector: 'action',
  actions: new Map<string, CompactActionRow>([
    ['create_page', { legacy: 'actual_dashboard_pages_create', fields: createFields }],
    ['rename_page', { legacy: 'actual_dashboard_pages_rename', fields: renameFields }],
    ['delete_page', { legacy: 'actual_dashboard_pages_delete', fields: pageOnlyFields('delete_page') }],
    ['reset_page', { legacy: 'actual_dashboard_pages_reset', fields: pageOnlyFields('reset_page') }],
    ['add_widget', { legacy: 'actual_dashboard_widgets_add', fields: addFields }],
    ['update_widget', { legacy: 'actual_dashboard_widgets_update', fields: updateWidgetFields }],
    ['remove_widget', { legacy: 'actual_dashboard_widgets_remove', fields: removeFields }],
    ['copy_widget', { legacy: 'actual_dashboard_widgets_copy', fields: copyFields }],
    ['update_layout', { legacy: 'actual_dashboard_layout_update', fields: layoutFields }],
  ]),
};
