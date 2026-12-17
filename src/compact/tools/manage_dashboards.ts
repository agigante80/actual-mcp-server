import { z } from 'zod';
import { CommonSchemas } from '../../lib/schemas/common.js';
import { asFields, needs, strict } from '../refine.js';
import { FULL_SURFACE } from '../types.js';
import type { CompactActionRow, CompactToolSpec, DescriptionContext } from '../types.js';

/**
 * manage_dashboards (#707): the compact front for the four dashboard PAGE writers. Selector
 * `action` is required. Nothing here imports the adapter. #708 adds the widget actions to this
 * tool, so the page text stays short (about a third of the per-tool ceiling).
 *
 * Mapping: create_page -> actual_dashboard_pages_create, rename_page -> _rename,
 * delete_page -> _delete, reset_page -> _reset. Every row passes its fields through flat; the
 * compact and legacy keys are the same (`page_id`, `name`), so there is no rename.
 *
 * Keys are `page_id` and `name`, never a plain `id`: #708 adds `widget_id`, and one tool with
 * two kinds of id must name them. Shared keys are ONE light optional schema object each, so the
 * published schema keeps them typed; the strict formats and required-ness are the per-row refines.
 * WRITE tool: `nullAsAbsent` is NOT set.
 */

const page_id = z.string().optional().describe('Dashboard page id, from list_entities type dashboard_page.');
const name = z.string().optional().describe('Page name, 1 to 255 characters.');

const REAL: Readonly<Record<string, z.ZodType>> = {
  page_id: CommonSchemas.dashboardPageId,
  name: CommonSchemas.name,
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

/** Names list_entities only when the same surface publishes it (#770); the four page actions share one toolset. */
function describe(ctx: DescriptionContext): string {
  return (
    'Create, rename, delete or reset dashboard pages; pick one `action`. Writes. ' +
    (ctx.hasTool('list_entities') ? 'To read pages and widgets use list_entities with type dashboard_page or dashboard_widget. ' : '') +
    'Other fields are refused. ' +
    'create_page: name. ' +
    'rename_page: page_id and name. ' +
    'delete_page: page_id; DESTRUCTIVE: the page and its widgets are removed; the only page is refused. ' +
    'reset_page: page_id; DESTRUCTIVE: its widgets are replaced by the 12 defaults, no undo. ' +
    'An unknown page_id is refused. ' +
    'Returns { result: { id, success: true } } (create_page), { result: { success: true } } (others).'
  );
}

export const manageDashboards: CompactToolSpec = {
  name: 'manage_dashboards',
  domain: 'Changing data',
  summary: 'Create, rename, delete or reset dashboard pages.',
  examplePrompt: 'Add a dashboard page called Yearly overview.',
  description: describe(FULL_SURFACE),
  describeFor: describe,
  selector: 'action',
  actions: new Map<string, CompactActionRow>([
    ['create_page', { legacy: 'actual_dashboard_pages_create', fields: createFields }],
    ['rename_page', { legacy: 'actual_dashboard_pages_rename', fields: renameFields }],
    ['delete_page', { legacy: 'actual_dashboard_pages_delete', fields: pageOnlyFields('delete_page') }],
    ['reset_page', { legacy: 'actual_dashboard_pages_reset', fields: pageOnlyFields('reset_page') }],
  ]),
};
