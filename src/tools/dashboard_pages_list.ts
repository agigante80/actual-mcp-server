import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_pages_list',
  description:
    'List the dashboard pages of Actual Budget in display order: id, name, sort_order. ' +
    'Use a page id with actual_dashboard_widgets_list to read its widgets.',
  schema: z.object({}),
  handler: async () => {
    return await adapter.getDashboardPages();
  },
  examples: [
    { description: 'List all dashboard pages', input: {} },
  ],
});
