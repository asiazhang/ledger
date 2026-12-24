import type {
  Budget,
  BudgetAnnualSummary,
  BudgetInput,
  BudgetProgress,
  BudgetUpdateInput,
} from "@ledger/types";
import { invoke } from "./invoke";

export const budgetApi = {
  listBudgets: () => invoke<Budget[]>("list_budgets"),
  createBudget: (input: BudgetInput) => invoke<string>("create_budget", { input }),
  updateBudget: (id: string, input: BudgetUpdateInput) =>
    invoke<void>("update_budget", { id, input }),
  deleteBudget: (id: string) => invoke<void>("delete_budget", { id }),
  budgetProgress: () => invoke<BudgetProgress[]>("budget_progress"),
  budgetAnnualSummary: () => invoke<BudgetAnnualSummary>("budget_annual_summary"),
};
