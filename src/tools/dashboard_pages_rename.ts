import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_pages_rename',
  description:
    'Rename a dashboard page of Actual Budget. page_id must be listed by actual_dashboard_pages_list; ' +
    'an unknown id is refused, so no page is created by mistake. The name is 1 to 255 characters and ' +
    'may repeat another page\'s name. Returns { success: true }.',
  schema: z.object({
    page_id: CommonSchemas.dashboardPageId,
    name: CommonSchemas.name,
  }),
  handler: async ({ page_id, name }) => {
    await adapter.renameDashboardPage(page_id, name);
    return { success: true as const };
  },
  examples: [
    { description: 'Rename a dashboard page', input: { page_id: '00000000-0000-4000-8000-000000000001', name: 'Yearly overview' } },
  ],
});
