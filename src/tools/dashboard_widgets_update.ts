import { z } from 'zod';
import { createTool } from '../lib/toolFactory.js';
import { CommonSchemas } from '../lib/schemas/common.js';
import { metaProblem, metaSchema } from '../lib/schemas/dashboards.js';
import adapter from '../lib/actual-adapter.js';

export default createTool({
  name: 'actual_dashboard_widgets_update',
  description:
    'Replace the meta (settings) of a dashboard widget of Actual Budget, whole: keys left out are lost, so read the widget with ' +
    'actual_dashboard_widgets_list first and send the full meta. null clears it, except for markdown-card and custom-report, which need a key. ' +
    'The rules of actual_dashboard_widgets_add apply for the widget\'s own type. Type, page, position and size do not change here ' +
    '(use actual_dashboard_layout_update for position and size). An unknown widget_id is refused. Returns { success: true }.',
  schema: z
    .strictObject({
      widget_id: CommonSchemas.dashboardWidgetId,
      meta: metaSchema,
    })
    .superRefine((value, ctx) => {
      if (value.meta === undefined) ctx.addIssue({ code: 'custom', path: ['meta'], message: 'meta is required; send null to clear it' });
      // The stored type is not known here; the adapter checks the type's own rules.
      else {
        const problem = metaProblem(undefined, value.meta);
        if (problem) ctx.addIssue({ code: 'custom', path: ['meta'], message: problem });
      }
    }),
  handler: async ({ widget_id, meta }) => {
    await adapter.updateDashboardWidget(widget_id, meta as Record<string, unknown> | null);
    return { success: true as const };
  },
  examples: [
    { description: 'Replace the text of a markdown widget', input: { widget_id: '00000000-0000-4000-8000-000000000002', meta: { content: 'New text' } } },
  ],
});
