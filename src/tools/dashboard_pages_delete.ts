import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_pages_delete',
  description:
    'DESTRUCTIVE: delete a dashboard page of Actual Budget together with its widgets; cannot be undone. ' +
    'page_id must be listed by actual_dashboard_pages_list; an unknown id is refused. ' +
    'The only remaining page cannot be deleted: create another first, or use actual_dashboard_pages_reset. ' +
    'Returns { success: true }.',
  schema: z.object({
    page_id: CommonSchemas.dashboardPageId,
  }),
  handler: async ({ page_id }) => {
    await adapter.deleteDashboardPage(page_id);
    return { success: true as const };
  },
  examples: [
    { description: 'Delete a dashboard page', input: { page_id: '00000000-0000-4000-8000-000000000001' } },
  ],
});
