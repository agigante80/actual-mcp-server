import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import { layoutSchema } from '../lib/schemas/dashboards.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_layout_update',
  description:
    'Move and resize widgets of one dashboard page of Actual Budget. layout is 1 to 100 entries of ' +
    '{ widget_id, x, y, width, height }, all required: x 0 to 11, y 0 to 1000, width 1 to 12, height 1 to 100, x + width at most 12. ' +
    'Every widget_id must be on page_id, otherwise nothing is written; an id twice is refused. Only these four numbers change: ' +
    'type and meta stay, and widgets left out keep their place. Overlap is not refused. Returns { success: true }.',
  schema: z.strictObject({
    page_id: CommonSchemas.dashboardPageId,
    layout: layoutSchema,
  }),
  handler: async ({ page_id, layout }) => {
    await adapter.updateDashboardLayout(page_id, layout);
    return { success: true as const };
  },
  examples: [
    { description: 'Move one widget', input: { page_id: '00000000-0000-4000-8000-000000000001', layout: [{ widget_id: '00000000-0000-4000-8000-000000000002', x: 4, y: 3, width: 6, height: 4 }] } },
  ],
});
