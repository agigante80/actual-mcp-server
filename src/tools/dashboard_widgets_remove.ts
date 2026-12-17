import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_widgets_remove',
  description:
    'DESTRUCTIVE: remove a widget from a dashboard page of Actual Budget; cannot be undone. ' +
    'widget_id must be listed by actual_dashboard_widgets_list; an unknown id is refused. Returns { success: true }.',
  schema: z.strictObject({
    widget_id: CommonSchemas.dashboardWidgetId,
  }),
  handler: async ({ widget_id }) => {
    await adapter.removeDashboardWidget(widget_id);
    return { success: true as const };
  },
  examples: [
    { description: 'Remove a widget', input: { widget_id: '00000000-0000-4000-8000-000000000002' } },
  ],
});
