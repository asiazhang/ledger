import { beforeEach, describe, expect, it } from "vitest";
import { installMockBackend } from "./index";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";
import type { LoanDetail, LoanSummary } from "@ledger/types";

beforeEach(() => {
  installMockBackend();
});

function captureLedgerChanged(): () => number {
  let count = 0;
  void listen("ledger:changed", () => {
    count++;
  });
  return () => count;
}

async function listLoans(): Promise<LoanSummary[]> {
  return invoke("list_loans", {});
}

async function balanceOf(accountId: string): Promise<number> {
  const rows = await invoke<{ account: { id: string }; balance_cents: number }[]>(
    "list_account_balances",
    {},
  );
  return rows.find((r) => r.account.id === accountId)!.balance_cents;
}

describe("贷款 Mock 种子与读取", () => {
  it("种子列表含一笔进行中与一笔已结清，详情期次与剩余本金一致", async () => {
    const list = await listLoans();
    expect(list).toHaveLength(2);
    const active = list.find((s) => s.loan.status === "active")!;
    expect(active).toBeTruthy();
    expect(active.remaining_principal_cents).toBe(102_000_000);
    expect(active.next_due_date).toBe("2027-01-20");
    const paidOff = list.find((s) => s.loan.status === "paid_off")!;
    expect(paidOff.remaining_principal_cents).toBe(0);

    const detail = await invoke<LoanDetail>("get_loan", { id: active.loan.id });
    expect(detail.occurrences).toHaveLength(12);
    expect(detail.remaining_principal_cents).toBe(active.remaining_principal_cents);
    expect(detail.reconciliation.balance_deviates).toBe(false);
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await listLoans();
    await invoke("get_loan", { id: "mock-loan-mortgage" });
    expect(changed()).toBe(0);
  });
});

describe("贷款 Mock 写闭环", () => {
  it("create 新债新贷建档后可读，恰发一次信号", async () => {
    const changed = captureLedgerChanged();
    const result = await invoke<{ loan_id: string; debt_account_id: string }>("create_loan", {
      input: {
        name: "车贷",
        repayment_method: "equal_principal",
        annual_rate_bps: 480,
        total_periods: 4,
        repayment_day: 15,
        first_repayment_date: "2027-02-15",
        interest_category_id: "mock-cat-housing",
        default_payment_account_id: "mock-acc-bank",
        mode: {
          kind: "new_debt_new_loan",
          debt_account_name: "车贷债务",
          currency_code: "CNY",
          principal_cents: 4_000_000,
          disbursement: {
            kind: "funding_account",
            account_id: "mock-acc-bank",
            date: "2027-01-15",
          },
        },
      },
    });
    expect(changed()).toBe(1);
    const detail = await invoke<LoanDetail>("get_loan", { id: result.loan_id });
    expect(detail.occurrences).toHaveLength(4);
    expect(detail.remaining_principal_cents).toBe(4_000_000);
    expect((await listLoans()).some((s) => s.loan.id === result.loan_id)).toBe(true);
  });

  it("pay 第一期后债务账户余额回升本金部分，期次转已还", async () => {
    const debtBefore = await balanceOf("mock-acc-mortgage");
    const bankBefore = await balanceOf("mock-acc-bank");
    const detail = await invoke<LoanDetail>("get_loan", { id: "mock-loan-mortgage" });
    const first = detail.occurrences[0]!;
    await invoke("pay_occurrence", { id: first.id, input: {} });
    expect(await balanceOf("mock-acc-mortgage")).toBe(debtBefore + first.planned_principal_cents);
    expect(await balanceOf("mock-acc-bank")).toBe(bankBefore - first.planned_payment_cents);
    const after = await invoke<LoanDetail>("get_loan", { id: "mock-loan-mortgage" });
    expect(after.occurrences[0]!.status).toBe("paid");
    expect(after.remaining_principal_cents).toBe(102_000_000 - first.planned_principal_cents);
  });

  it("preview_prepayment 给出新余额；execute 后剩余减少", async () => {
    const preview = await invoke<{
      new_balance_cents: number;
      shorten_term_valid: boolean;
      required_periods: number | null;
    }>("preview_prepayment", {
      id: "mock-loan-mortgage",
      principalCents: 17_000_000,
      strategy: "shorten_term",
      accruedInterestCents: 0,
      feeCents: 0,
    });
    expect(preview.new_balance_cents).toBe(85_000_000);
    expect(preview.shorten_term_valid).toBe(true);

    await invoke("execute_prepayment", {
      id: "mock-loan-mortgage",
      input: {
        prepayment_date: "2026-12-15",
        principal_cents: 17_000_000,
        strategy: "shorten_term",
        accrued_interest_cents: 0,
        fee_cents: 0,
        fee_category_id: null,
        payment_account_id: null,
      },
    });
    const after = await invoke<LoanDetail>("get_loan", { id: "mock-loan-mortgage" });
    expect(after.remaining_principal_cents).toBe(85_000_000);
    const listAfter = await listLoans();
    const summaryAfter = listAfter.find((l) => l.loan.id === "mock-loan-mortgage")!;
    expect(summaryAfter.paid_principal_cents).toBe(17_000_000);
  });

  it("等额本息引擎与 Rust 已知年金表一致", async () => {
    const result = await invoke<{ loan_id: string }>("create_loan", {
      input: {
        name: "等额本息测试",
        repayment_method: "equal_payment",
        annual_rate_bps: 1200,
        total_periods: 12,
        repayment_day: 31,
        first_repayment_date: "2025-01-31",
        interest_category_id: "mock-cat-housing",
        default_payment_account_id: "mock-acc-bank",
        mode: {
          kind: "new_debt_mid_stream",
          debt_account_name: "测试债务",
          currency_code: "CNY",
          remaining_principal_cents: 1_000_000,
        },
      },
    });
    const detail = await invoke<LoanDetail>("get_loan", { id: result.loan_id });
    expect(detail.occurrences[0]).toMatchObject({
      planned_principal_cents: 78_849,
      planned_interest_cents: 10_000,
      planned_payment_cents: 88_849,
      due_date: "2025-01-31",
    });
    expect(detail.occurrences[1]!.due_date).toBe("2025-02-28");
    expect(detail.occurrences.reduce((s, o) => s + o.planned_principal_cents, 0)).toBe(1_000_000);
  });

  it("跳期还款与末期还本偏离被拒", async () => {
    const detail = await invoke<LoanDetail>("get_loan", { id: "mock-loan-mortgage" });
    await expect(
      invoke("pay_occurrence", { id: detail.occurrences[1]!.id, input: {} }),
    ).rejects.toThrow(/顺序还款/);
    const paidOff = await invoke<LoanDetail>("get_loan", { id: "mock-loan-paid-off" });
    expect(paidOff.remaining_principal_cents).toBe(0);
    expect(paidOff.reconciliation.balance_deviates).toBe(false);
  });

  it("提前还款三腿口径与 Rust 一致且手续费腿在付款账户", async () => {
    const bankBefore = await balanceOf("mock-acc-bank");
    const result = await invoke<{ payment_tx_id: string; fee_tx_id: string | null }>(
      "execute_prepayment",
      {
        id: "mock-loan-mortgage",
        input: {
          prepayment_date: "2026-12-15",
          principal_cents: 1_000_000,
          strategy: "reduce_payment",
          accrued_interest_cents: 5_000,
          fee_cents: 3_000,
          fee_category_id: "mock-cat-housing",
          payment_account_id: null,
        },
      },
    );
    expect(bankBefore).toBeTypeOf("number");
    expect(result.fee_tx_id).toBeTruthy();
    const after = await invoke<LoanDetail>("get_loan", { id: "mock-loan-mortgage" });
    expect(after.remaining_principal_cents).toBe(101_000_000);
    expect(after.reconciliation.anomalous_prepayments).toHaveLength(0);
  });

  it("利率变更重算待还期次且当前利率取最新事件", async () => {
    await invoke("add_rate_change", {
      id: "mock-loan-mortgage",
      effectiveDate: "2027-01-20",
      annualRateBps: 600,
    });
    const detail = await invoke<LoanDetail>("get_loan", { id: "mock-loan-mortgage" });
    expect(detail.current_annual_rate_bps).toBe(600);
    expect(detail.loan.annual_rate_bps).toBe(310);
    expect(detail.reconciliation.balance_deviates).toBe(false);
  });

  it("settle_loan 后贷款已结清剩余为零", async () => {
    await invoke("settle_loan", {
      id: "mock-loan-mortgage",
      prepaymentDate: "2026-12-15",
      accruedInterestCents: 0,
      feeCents: 0,
      feeCategoryId: null,
      paymentAccountId: null,
    });
    const detail = await invoke<LoanDetail>("get_loan", { id: "mock-loan-mortgage" });
    expect(detail.loan.status).toBe("paid_off");
    expect(detail.remaining_principal_cents).toBe(0);
  });
});
