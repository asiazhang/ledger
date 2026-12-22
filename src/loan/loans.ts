import { defineStore } from "pinia";
import { ref } from "vue";
import { api } from "@ledger/api";
import { createPushFirstList } from "@/composables/push-first-list";
import type {
  CreateLoanInput,
  CreateLoanPreview,
  CreateLoanResult,
  LoanDetail,
  LoanSummary,
  PayOccurrenceInput,
  PayOccurrenceResult,
  PrepayInput,
  PrepaymentPreview,
  PrepaymentStrategy,
  PrepayResult,
  ReconcileLeg,
  RepairDriftMode,
  RepairDriftResult,
  RepairMissingLegResult,
  RepairPrepaymentMissingLegResult,
} from "@ledger/types";

export const useLoansStore = defineStore("loans", () => {
  const loans = ref<LoanSummary[]>([]);

  const { status, error, version, refresh, invalidate } = createPushFirstList(
    () => api.listLoans(),
    (list) => {
      loans.value = list;
    },
  );

  async function loadDetail(id: string): Promise<LoanDetail> {
    return api.getLoan(id);
  }

  async function previewPrepayment(
    id: string,
    principal_cents: number,
    strategy: PrepaymentStrategy,
    accrued_interest_cents: number,
    fee_cents: number,
  ): Promise<PrepaymentPreview> {
    return api.previewPrepayment(id, principal_cents, strategy, accrued_interest_cents, fee_cents);
  }

  async function previewCreateLoan(input: CreateLoanInput): Promise<CreateLoanPreview> {
    return api.previewCreateLoan(input);
  }

  async function createLoan(input: CreateLoanInput): Promise<CreateLoanResult> {
    const result = await api.createLoan(input);
    await refresh().catch(() => {});
    return result;
  }

  async function changeDefaultPaymentAccount(id: string, accountId: string): Promise<void> {
    await api.changeDefaultPaymentAccount(id, accountId);
    await refresh().catch(() => {});
  }

  async function remove(id: string): Promise<void> {
    await api.deleteLoan(id);
    await refresh().catch(() => {});
  }

  async function payOccurrence(
    id: string,
    input: PayOccurrenceInput,
  ): Promise<PayOccurrenceResult> {
    const result = await api.payOccurrence(id, input);
    await refresh().catch(() => {});
    return result;
  }

  async function cancelPaidOccurrence(id: string): Promise<void> {
    await api.cancelPaidOccurrence(id);
    await refresh().catch(() => {});
  }

  async function addRateChange(
    id: string,
    effectiveDate: string,
    annualRateBps: number,
  ): Promise<string> {
    const eventId = await api.addRateChange(id, effectiveDate, annualRateBps);
    await refresh().catch(() => {});
    return eventId;
  }

  async function revokeRateChange(id: string): Promise<void> {
    await api.revokeRateChange(id);
    await refresh().catch(() => {});
  }

  async function executePrepayment(id: string, input: PrepayInput): Promise<PrepayResult> {
    const result = await api.executePrepayment(id, input);
    await refresh().catch(() => {});
    return result;
  }

  async function revokePrepayment(id: string): Promise<void> {
    await api.revokePrepayment(id);
    await refresh().catch(() => {});
  }

  async function settleLoan(
    id: string,
    prepaymentDate: string,
    accruedInterestCents: number,
    feeCents: number,
    feeCategoryId?: string | null,
    paymentAccountId?: string | null,
  ): Promise<PrepayResult> {
    const result = await api.settleLoan(
      id,
      prepaymentDate,
      accruedInterestCents,
      feeCents,
      feeCategoryId ?? null,
      paymentAccountId ?? null,
    );
    await refresh().catch(() => {});
    return result;
  }

  async function repairMissingLeg(id: string, leg: ReconcileLeg): Promise<RepairMissingLegResult> {
    const result = await api.repairMissingLeg(id, leg);
    await refresh().catch(() => {});
    return result;
  }

  async function repairAmountDrift(id: string, mode: RepairDriftMode): Promise<RepairDriftResult> {
    const result = await api.repairAmountDrift(id, mode);
    await refresh().catch(() => {});
    return result;
  }

  async function revokeResidualLeg(id: string): Promise<void> {
    await api.revokeResidualLeg(id);
    await refresh().catch(() => {});
  }

  async function repairPrepaymentMissingLeg(
    id: string,
    leg: ReconcileLeg,
  ): Promise<RepairPrepaymentMissingLegResult> {
    const result = await api.repairPrepaymentMissingLeg(id, leg);
    await refresh().catch(() => {});
    return result;
  }

  return {
    loans,
    status,
    error,
    version,
    refresh,
    invalidate,
    loadDetail,
    previewCreateLoan,
    previewPrepayment,
    createLoan,
    changeDefaultPaymentAccount,
    remove,
    payOccurrence,
    cancelPaidOccurrence,
    addRateChange,
    revokeRateChange,
    executePrepayment,
    revokePrepayment,
    settleLoan,
    repairMissingLeg,
    repairAmountDrift,
    revokeResidualLeg,
    repairPrepaymentMissingLeg,
  };
});
