import config from '../../config.js';
import { parseConfiguredBudgets, type BudgetConfig } from '../budget-registry.js';
import { NoDefaultBudgetRefusal } from '../errors.js';

const { registry: budgetRegistry, defaultBudget } = parseConfiguredBudgets(process.env, {
  serverUrl: config.ACTUAL_SERVER_URL,
  password: config.ACTUAL_PASSWORD,
  syncId: config.ACTUAL_BUDGET_SYNC_ID,
  encryptionPassword: config.ACTUAL_BUDGET_PASSWORD,
});

export { budgetRegistry };

/** Numbered aliases (including an alias named Default) never supply the service default. */
export function getDefaultBudget(): BudgetConfig {
  if (!defaultBudget) throw new NoDefaultBudgetRefusal();
  return defaultBudget;
}
