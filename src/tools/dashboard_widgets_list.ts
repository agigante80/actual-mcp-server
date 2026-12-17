import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_widgets_list',
  description:
    'List the dashboard widgets of Actual Budget: id, dashboard_page_id, type, width, height, x, y and meta ' +
    '(the widget settings as an object, or null). Give page_id (from actual_dashboard_pages_list) for one page; ' +
    'without it the widgets of every page are returned. An unknown page_id is refused.',
  schema: z.object({
    page_id: CommonSchemas.dashboardPageId.optional(),
  }),
  handler: async (input) => {
    return await adapter.getDashboardWidgets(input.page_id);
  },
  examples: [
    { description: 'List the widgets of every page', input: {} },
    { description: 'List the widgets of one page', input: { page_id: '00000000-0000-4000-8000-000000000001' } },
  ],
});
