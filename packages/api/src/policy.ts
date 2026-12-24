import type { Policy, PolicyInput, PolicyStats } from "@ledger/types";
import { invoke } from "./invoke";

export const policyApi = {
  listPolicies: () => invoke<Policy[]>("list_policies"),
  listPolicyStats: () => invoke<PolicyStats[]>("list_policy_stats"),
  createPolicy: (input: PolicyInput) => invoke<string>("create_policy", { input }),
  updatePolicy: (id: string, input: PolicyInput) => invoke<void>("update_policy", { id, input }),
  deletePolicy: (id: string) => invoke<void>("delete_policy", { id }),
};
