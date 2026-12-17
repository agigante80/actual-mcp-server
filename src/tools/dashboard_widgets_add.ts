import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import { checkAddWidget, gridHeight, gridWidth, gridX, gridY, metaSchema, widgetTypeSchema } from '../lib/schemas/dashboards.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_widgets_add',
  description:
    'Add a widget to a dashboard page of Actual Budget. page_id comes from actual_dashboard_pages_list. ' +
    'widget_type is one of the 14 types; markdown-card needs meta.content (and may take meta.text_align left, right or center), ' +
    'custom-report needs meta.id of a saved report, summary-card meta.content is a JSON string; other meta keys are not checked, ' +
    'so copy the shape of an existing widget of that type. meta is at most 20,000 bytes and 10 levels deep. ' +
    'Without x and y (give both or neither) the widget goes at the end of the page; width defaults to 4 and height to 2 (3 for sankey-card), ' +
    'the grid has 12 columns. The id is generated and returned; overlap is not refused. Not idempotent. Returns { id, success: true }.',
  schema: z
    .strictObject({
      page_id: CommonSchemas.dashboardPageId,
      widget_type: widgetTypeSchema.describe('One of the 14 widget types, for example markdown-card or net-worth-card.'),
      meta: metaSchema.optional(),
      x: gridX.optional().describe('Column of the left edge, 0 to 11; give it with y, or neither.'),
      y: gridY.optional().describe('Row of the top edge, 0 to 1000; give it with x, or neither.'),
      width: gridWidth.optional().describe('Width in columns, 1 to 12 (4 when omitted); x + width is at most 12.'),
      height: gridHeight.optional().describe('Height in rows, 1 to 100 (2 when omitted, 3 for sankey-card).'),
    })
    .superRefine((value, ctx) => checkAddWidget(value, ctx)),
  handler: async (input) => {
    const id = await adapter.addDashboardWidget(input);
    return { id, success: true as const };
  },
  examples: [
    { description: 'Add a text widget at the end of a page', input: { page_id: '00000000-0000-4000-8000-000000000001', widget_type: 'markdown-card', meta: { content: 'Notes' } } },
  ],
});
