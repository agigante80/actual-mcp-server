import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_pages_create',
  description:
    'Create an empty dashboard page in Actual Budget, added after the existing pages. ' +
    'The name is 1 to 255 characters; a name another page already has is allowed, so address pages by id. ' +
    'Not idempotent: a repeat call creates another page. Returns { id, success: true }; ' +
    'read it back with actual_dashboard_pages_list.',
  schema: z.object({
    name: CommonSchemas.name,
  }),
  handler: async ({ name }) => {
    const id = await adapter.createDashboardPage(name);
    return { id, success: true as const };
  },
  examples: [
    { description: 'Create a dashboard page', input: { name: 'Monthly overview' } },
  ],
});
