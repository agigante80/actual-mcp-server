/**
 * #708: the rules of a dashboard widget that are ours, because upstream validates nothing on a write
 * (an unknown type, an off-grid position and an unknown page were all stored when probed on
 * @actual-app/api 26.12.0). Used by the five legacy widget tools and by the compact manage_dashboards
 * rows, so a rule and its wording exist once.
 *
 * `metaProblem` is the ONE place the `meta` rules live: add_widget runs it from its schema (the type is
 * the one given), and update_widget's adapter method runs it with the STORED type, because the update
 * names no type. The two therefore refuse the same input with the same words.
 */
import { z } from 'zod';
import { UUID_PATTERN } from '../constants.js';
import { CommonSchemas } from './common.js';

/** The widget types of @actual-app/api 26.12.0 (isWidgetType upstream). */
export const WIDGET_TYPES = [
  'net-worth-card',
  'cash-flow-card',
  'spending-card',
  'crossover-card',
  'budget-analysis-card',
  'markdown-card',
  'summary-card',
  'calendar-card',
  'formula-card',
  'custom-report',
  'sankey-card',
  'balance-forecast-card',
  'age-of-money-card',
  'monte-carlo-card',
] as const;

/** The grid has 12 columns; the app wraps an auto-placed widget at 12. */
export const GRID_COLUMNS = 12;
/** What the app uses for a widget it adds: 4 wide and 2 high, a sankey 3 high. */
export const DEFAULT_WIDTH = 4;
export const DEFAULT_HEIGHT = 2;
export const SANKEY_HEIGHT = 3;
export const defaultHeight = (type: string): number => (type === 'sankey-card' ? SANKEY_HEIGHT : DEFAULT_HEIGHT);

export const META_MAX_BYTES = 20_000;
export const META_MAX_DEPTH = 10;
export const LAYOUT_MAX_ENTRIES = 100;

const range = (name: string, min: number, max: number) =>
  z.number().int(`${name} must be an integer from ${min} to ${max}`).min(min, `${name} must be an integer from ${min} to ${max}`).max(max, `${name} must be an integer from ${min} to ${max}`);

export const gridX = range('x', 0, GRID_COLUMNS - 1);
export const gridY = range('y', 0, 1000);
export const gridWidth = range('width', 1, GRID_COLUMNS);
export const gridHeight = range('height', 1, 100);

export const widgetTypeSchema = z.enum(WIDGET_TYPES);

const TEXT_ALIGNS: readonly unknown[] = ['left', 'right', 'center'];
/** What the app's summary card can draw. Any other `type` makes it throw, and a content of `null` crashes it. */
const SUMMARY_TYPES: readonly unknown[] = ['sum', 'avgPerMonth', 'avgPerYear', 'avgPerTransact', 'percentage'];
const REQUIRED_META: Readonly<Record<string, { key: string }>> = {
  'markdown-card': { key: 'content' },
  'custom-report': { key: 'id' },
};

/** True when `value` nests deeper than `limit` levels (the top-level object is level 1). Iterative, so a hostile depth cannot overflow the stack. */
function deeperThan(value: unknown, limit: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 1]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!;
    if (node === null || typeof node !== 'object') continue;
    if (depth > limit) return true;
    for (const child of Object.values(node)) stack.push([child, depth + 1]);
  }
  return false;
}

/**
 * The refusal text for a widget `meta`, or null when it passes. `type` is the widget's type, or
 * undefined when it is not known yet (the generic checks only). `meta` undefined and null both mean
 * "no settings": fine for most types, refused for the two that need a key.
 *
 * Any type: a JSON object, at most 20,000 bytes serialised, at most 10 levels deep. markdown-card:
 * `content` is a string, `text_align` is left, right or center. custom-report: `id` is a UUID (that it
 * names a saved report is the adapter's check). summary-card: `content`, when present, is a string
 * that parses as a JSON object with a supported `type`, because the app parses it and reads `type`. Every other key and type passes through unchecked.
 */
export function metaProblem(type: string | undefined, meta: unknown): string | null {
  const required = type === undefined ? undefined : REQUIRED_META[type];
  if (meta === undefined || meta === null) return required ? `meta.${required.key} is required for ${type}` : null;
  if (typeof meta !== 'object' || Array.isArray(meta)) return 'meta must be a JSON object';
  let json: string;
  try {
    json = JSON.stringify(meta);
  } catch {
    return 'meta must be plain JSON';
  }
  if (Buffer.byteLength(json) > META_MAX_BYTES) return `meta must be at most ${META_MAX_BYTES} bytes when serialised`;
  if (deeperThan(meta, META_MAX_DEPTH)) return `meta must be at most ${META_MAX_DEPTH} levels deep`;
  const m = meta as Record<string, unknown>;
  if (type === 'markdown-card') {
    if (m.content === undefined) return 'meta.content is required for markdown-card';
    if (typeof m.content !== 'string') return 'meta.content must be a string';
    if (m.text_align !== undefined && !TEXT_ALIGNS.includes(m.text_align)) return 'meta.text_align must be left, right or center';
  } else if (type === 'custom-report') {
    if (m.id === undefined) return 'meta.id is required for custom-report';
    if (typeof m.id !== 'string' || !UUID_PATTERN.test(m.id)) return 'meta.id must be the UUID of a saved report';
  } else if (type === 'summary-card' && m.content !== undefined) {
    if (typeof m.content !== 'string') return 'meta.content must be a string';
    let content: unknown;
    try {
      content = JSON.parse(m.content);
    } catch {
      return 'meta.content must be a string that parses as JSON';
    }
    const summaryType = content !== null && typeof content === 'object' ? (content as { type?: unknown }).type : undefined;
    if (!SUMMARY_TYPES.includes(summaryType)) return `meta.content of a summary-card must be a JSON object whose type is one of ${SUMMARY_TYPES.join(', ')}`;
  }
  return null;
}

/** The `meta` value of the tools: an object, or null to clear. Published as a plain type list, with no anyOf. */
export const metaSchema = z.any().meta({
  type: ['object', 'null'],
  description: 'Widget settings object; replaces the stored one whole.',
});

/** `x and y` come together or not at all; `x + width` stays inside the 12 columns (an omitted width is 4). */
export const PLACEMENT_PAIR_MESSAGE = 'x and y: give both, or neither to place the widget at the end of the page';

export function placementProblems(v: { x?: unknown; y?: unknown; width?: unknown }): Array<{ key: string; message: string }> {
  const out: Array<{ key: string; message: string }> = [];
  if ((v.x === undefined) !== (v.y === undefined)) out.push({ key: v.x === undefined ? 'x' : 'y', message: PLACEMENT_PAIR_MESSAGE });
  if (typeof v.x === 'number') {
    const width = typeof v.width === 'number' ? v.width : v.width === undefined ? DEFAULT_WIDTH : undefined;
    if (width !== undefined && v.x + width > GRID_COLUMNS) {
      out.push({ key: v.width === undefined ? 'x' : 'width', message: `x + width must be at most ${GRID_COLUMNS}${v.width === undefined ? ` (width is ${DEFAULT_WIDTH} when omitted)` : ''}` });
    }
  }
  return out;
}

/** The checks on an add_widget call that span fields; the single-key bounds are the schemas above. */
export function checkAddWidget(v: { widget_type?: unknown; meta?: unknown; x?: unknown; y?: unknown; width?: unknown }, ctx: z.RefinementCtx): void {
  for (const p of placementProblems(v)) ctx.addIssue({ code: 'custom', path: [p.key], message: p.message });
  if (typeof v.widget_type === 'string' && (WIDGET_TYPES as readonly string[]).includes(v.widget_type)) {
    const problem = metaProblem(v.widget_type, v.meta);
    if (problem) ctx.addIssue({ code: 'custom', path: ['meta'], message: problem });
  }
}

/** One entry of update_layout: the four numbers of a widget, all required. */
export const layoutEntrySchema = z
  .strictObject({
    widget_id: CommonSchemas.dashboardWidgetId,
    x: gridX.describe('Column of the left edge, 0 to 11.'),
    y: gridY.describe('Row of the top edge, 0 to 1000.'),
    width: gridWidth.describe('Width in columns, 1 to 12; x + width is at most 12.'),
    height: gridHeight.describe('Height in rows, 1 to 100.'),
  })
  .superRefine((entry, ctx) => {
    if (entry.x + entry.width > GRID_COLUMNS) ctx.addIssue({ code: 'custom', path: ['width'], message: `x + width must be at most ${GRID_COLUMNS}` });
  });

/** 1 to 100 entries, no widget twice. */
export const layoutSchema = z
  .array(layoutEntrySchema)
  .describe('The new places of the page widgets: 1 to 100 entries, none twice, every widget_id on the page.')
  .min(1, 'layout needs at least one entry')
  .max(LAYOUT_MAX_ENTRIES, `layout takes at most ${LAYOUT_MAX_ENTRIES} entries`)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      if (seen.has(entry.widget_id)) ctx.addIssue({ code: 'custom', path: [index, 'widget_id'], message: `widget_id "${entry.widget_id}" is listed twice` });
      seen.add(entry.widget_id);
    });
  });
