import type { SavingsGoalInput, SavingsGoalProgress, SavingsGoalUpdateInput } from "@ledger/types";
import { invoke } from "./invoke";

export const savingsGoalApi = {
  savingsGoalProgress: () => invoke<SavingsGoalProgress[]>("savings_goal_progress"),
  createSavingsGoal: (input: SavingsGoalInput) => invoke<string>("create_savings_goal", { input }),
  updateSavingsGoal: (id: string, input: SavingsGoalUpdateInput) =>
    invoke<void>("update_savings_goal", { id, input }),
  archiveSavingsGoal: (id: string) => invoke<void>("archive_savings_goal", { id }),
  unarchiveSavingsGoal: (id: string) => invoke<void>("unarchive_savings_goal", { id }),
  deleteSavingsGoal: (id: string) => invoke<void>("delete_savings_goal", { id }),
};
