export interface CreateFormDraft {
  amountText: string;
  date: number;
  note: string;
  accountId?: string | null;
  merchantRef?: string | null;
  policyId?: string | null;
}
