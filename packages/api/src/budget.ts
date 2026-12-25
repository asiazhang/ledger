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
  budgetProgress: (year?: number) => invoke<BudgetProgress[]>("budget_progress", { year }),
  budgetAnnualSummary: (year?: number) =>
    invoke<BudgetAnnualSummary>("budget_annual_summary", { year }),
};
