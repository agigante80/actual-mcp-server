import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_pages_reset',
  description:
    'DESTRUCTIVE: replace every widget of a dashboard page of Actual Budget with the 12 default widgets; ' +
    'the layout it had is lost and there is no undo. page_id must be listed by actual_dashboard_pages_list; ' +
    'an unknown id is refused. Returns { success: true }.',
  schema: z.object({
    page_id: CommonSchemas.dashboardPageId,
  }),
  handler: async ({ page_id }) => {
    await adapter.resetDashboardPage(page_id);
    return { success: true as const };
  },
  examples: [
    { description: 'Restore the default widgets of a page', input: { page_id: '00000000-0000-4000-8000-000000000001' } },
  ],
});
