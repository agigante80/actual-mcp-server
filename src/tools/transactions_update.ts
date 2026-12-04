import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool.d.js';
import adapter from '../lib/actual-adapter.js';
import { CommonSchemas, TX_UPDATE_NEEDS_A_FIELD, hasFieldToChange } from '../lib/schemas/common.js';

const InputSchema = z.object({
  // #380: REQUIRED, and typed. It was `.optional()` with the describe "optional for smoke
  // tests, required for actual usage": a published contract weakened to suit a test. The
  // handler then returned `{ success: true }` for a call with no id, writing nothing, which
  // is the #350 failure this project has spent three releases removing. A model that omitted
  // the id was told its edit had succeeded.
  //
  // The smoke test does supply an id (generated_tools.smoke.test.js), so the escape hatch
  // was not even load bearing when it was removed.
  id: CommonSchemas.transactionId.describe('Transaction ID to update'),
  fields: z.object({
    account: z.string().optional().describe('Account ID'),
    date: CommonSchemas.date.optional().describe('Transaction date (YYYY-MM-DD)'),
    amount: z.number().optional().describe('Amount in cents (e.g., 1000 = $10.00)'),
    payee: z.string().nullable().optional().describe('Payee ID; null clears'),
    payee_name: z.string().nullable().optional().describe('Payee name; found or created'),
    imported_payee: z.string().nullable().optional().describe('Original imported payee name'),
    category: z.string().nullable().optional().describe('Category ID'),
    notes: z.string().nullable().optional().describe('Transaction notes'),
    imported_id: z.string().nullable().optional().describe('Original imported transaction ID'),
    cleared: z.boolean().nullable().optional().describe('Whether transaction is cleared'),
    reconciled: z.boolean().nullable().optional().describe('Whether transaction is reconciled'),
    // #305: edit the children of an existing split. #489: or split a PLAIN transaction in
    // place (same id, so imported_id and bank-sync matching are kept). The child amounts must
    // sum to the parent amount, and a split child cannot itself be split; both are enforced in
    // the adapter pre-flight (it reads is_parent, is_child and amount), because the stored
    // amount is not part of this input.
    subtransactions: CommonSchemas.subtransactions
      .optional()
      .describe('Split children. On a plain transaction this splits it in place (same id, import fields kept); on a split it replaces the children. Amounts must sum to the parent amount.'),
  })
    // #746: strict, so an unknown key is refused instead of stripped. transfer_id was a field here:
    // `transfer_id: null` on a transfer side wrote a second mirror row upstream (duplicated money).
    // A transfer link is upstream-managed and has no safe edit, so the key is gone; stripping it
    // silently would have turned that call into `fields: {}` and a success lie.
    .strict()
    // #815: an update that changes nothing is refused instead of reported as a success.
    .refine((v) => hasFieldToChange(v, ''), { message: TX_UPDATE_NEEDS_A_FIELD })
    .describe('Fields to update'),
  // #874: opt-in to upstream's behaviour (a new counterpart row) when the other account may already hold it.
  create_counterpart: z.boolean().optional().describe('true: add the transfer row anyway'),
});


const tool: ToolDefinition = {
  name: 'actual_transactions_update',
  description:
    'Update an existing transaction in Actual Budget. Provide the transaction ID and the fields you want to update. ' +
    'To split an existing transaction across categories in one call, pass fields.subtransactions (amounts summing to the transaction amount): ' +
    'it is split in place, keeping its id and import fields, and the result lists the new child ids. ' +
    'The parent\'s own category is cleared; a child that names no category inherits it. ' +
    'An unknown payee or category id is refused and nothing is changed. ' +
    'On a split, changing the parent amount or a child amount alone is refused unless the children still sum to the parent; send subtransactions instead. ' +
    'A transfer payee is refused when its account already has an unlinked row of the opposite amount within 7 days, since a second row would be added there; create_counterpart: true adds it anyway.',
  inputSchema: InputSchema,
  call: async (args: unknown, _meta?: unknown) => {
    const input = InputSchema.parse(args || {});
    const split = (await adapter.updateTransaction(input.id, input.fields, { createCounterpart: input.create_counterpart }))?.split;
    // #489: name the children only when a split was CREATED, so the common edit keeps its shape.
    return split ? { success: true, split } : { success: true };
  },
};

export default tool;
