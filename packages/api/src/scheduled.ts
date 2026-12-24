import type {
  CreateScheduledInput,
  ExecuteOccurrenceInput,
  ScheduledTransactionDetail,
  ScheduledTransactionWithExt,
  SubscriptionSpendOverview,
  UpdateStatusInput,
  UpdateSubscriptionInput,
} from "@ledger/types";
import { invoke } from "./invoke";

export const scheduledApi = {
  createScheduledTransaction: (input: CreateScheduledInput) =>
    invoke<string>("create_scheduled_transaction", { input }),
  listScheduledTransactions: () =>
    invoke<ScheduledTransactionWithExt[]>("list_scheduled_transactions"),
  getScheduledTransactionDetail: (id: string) =>
    invoke<ScheduledTransactionDetail>("get_scheduled_transaction_detail", { id }),
  updateScheduledTransactionStatus: (input: UpdateStatusInput) =>
    invoke<void>("update_scheduled_transaction_status", { input }),
  updateScheduledSubscription: (input: UpdateSubscriptionInput) =>
    invoke<void>("update_scheduled_subscription", { input }),
  executeScheduledOccurrence: (input: ExecuteOccurrenceInput) =>
    invoke<string>("execute_scheduled_occurrence", { input }),
  expandScheduledOccurrences: (id: string) =>
    invoke<string[]>("expand_scheduled_occurrences", { id }),
  subscriptionSpendOverview: () => invoke<SubscriptionSpendOverview>("subscription_spend_overview"),
};
