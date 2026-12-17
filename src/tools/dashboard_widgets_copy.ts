import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_widgets_copy',
  description:
    'Copy a dashboard widget of Actual Budget onto a page, placed at the end of it. widget_id comes from actual_dashboard_widgets_list, ' +
    'page_id (the target, the widget\'s own page is allowed) from actual_dashboard_pages_list; an unknown id of either is refused. ' +
    'The copy keeps type, size and meta (a missing meta becomes {}). Not idempotent: a repeat call adds another copy. ' +
    'The new widget\'s id is not returned: list the page\'s widgets. Returns { success: true }.',
  schema: z.strictObject({
    widget_id: CommonSchemas.dashboardWidgetId,
    page_id: CommonSchemas.dashboardPageId,
  }),
  handler: async ({ widget_id, page_id }) => {
    await adapter.copyDashboardWidget(widget_id, page_id);
    return { success: true as const };
  },
  examples: [
    { description: 'Copy a widget to another page', input: { widget_id: '00000000-0000-4000-8000-000000000002', page_id: '00000000-0000-4000-8000-000000000001' } },
  ],
});
