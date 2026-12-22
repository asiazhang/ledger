import { describe, it, expect, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import LoansView from "@/views/LoansView.vue";
import LoanDetailView from "@/views/LoanDetailView.vue";
import { routes } from "@/router";
import type { Loan, LoanDetail, LoanSummary } from "@ledger/types";

function makeLoan(partial: Partial<Loan> = {}): Loan {
  return {
    id: "loan-1",
    name: "住房贷款",
    debt_account_id: "debt-1",
    default_payment_account_id: "bank-1",
    interest_category_id: "cat-interest",
    repayment_method: "equal_payment",
    initial_principal_cents: 102_000_000,
    annual_rate_bps: 310,
    total_periods: 12,
    repayment_day: 20,
    first_repayment_date: "2027-01-20",
    status: "active",
    created_at: "2026-12-15T09:00:00Z",
    updated_at: "2026-12-15T09:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    ...partial,
  };
}

function makeSummary(partial: Partial<LoanSummary> = {}): LoanSummary {
  return {
    loan: makeLoan(),
    remaining_principal_cents: 102_000_000,
    next_due_date: "2027-01-20",
    next_planned_payment_cents: 8_763_500,
    ...partial,
  };
}

function makeDetail(): LoanDetail {
  return {
    loan: makeLoan(),
    occurrences: [
      {
        id: "occ-1",
        loan_id: "loan-1",
        period_number: 1,
        due_date: "2027-01-20",
        planned_payment_cents: 8_763_500,
        planned_principal_cents: 8_500_000,
        planned_interest_cents: 263_500,
        actual_payment_cents: null,
        actual_interest_cents: null,
        status: "pending",
        payment_tx_id: null,
        interest_tx_id: null,
        idempotency_key: "key-1",
        created_at: "2026-12-15T09:00:00Z",
        updated_at: "2026-12-15T09:00:00Z",
        version: 1,
        device_id: "test",
        is_deleted: false,
      },
    ],
    rate_changes: [],
    prepayments: [],
    reconciliation: {
      loan_id: "loan-1",
      anomalous_occurrences: [],
      anomalous_prepayments: [],
      debt_balance_cents: -102_000_000,
      pending_principal_cents: 102_000_000,
      balance_deviation_cents: 0,
      balance_deviates: false,
    },
    remaining_principal_cents: 102_000_000,
  };
}

let summaries: LoanSummary[];

beforeEach(() => {
  summaries = [makeSummary()];
  wireInvokeSeam({
    overrides: {
      list_loans: () => Promise.resolve(summaries),
      get_loan: () => Promise.resolve(makeDetail()),
      list_currencies: () =>
        Promise.resolve([{ code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 }]),
    },
  });
});

describe("LoansView 贷款列表骨架（#2586）", () => {
  it("挂载即拉取：渲染名称、剩余本金、利率、方式与下次还款", async () => {
    const wrapper = mount(LoansView);
    await flushPromises();
    expect(wrapper.text()).toContain("住房贷款");
    expect(wrapper.text()).toContain("剩余本金");
    expect(wrapper.text()).toContain("3.10%");
    expect(wrapper.text()).toContain("等额本息");
    expect(wrapper.text()).toContain("2027-01-20");
    expect(wrapper.text()).toContain("进行中");
  });

  it("空列表显示空态引导", async () => {
    summaries = [];
    const wrapper = mount(LoansView);
    await flushPromises();
    expect(wrapper.text()).toContain("还没有贷款档案");
  });
});

describe("LoanDetailView 贷款详情骨架（#2586）", () => {
  it("按路由 id 拉取详情：渲染贷款名与期次行", async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push("/loans/loan-1");
    await router.isReady();
    const wrapper = mount(LoanDetailView, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.text()).toContain("住房贷款");
    expect(wrapper.text()).toContain("待还");
    expect(wrapper.text()).toContain("2027-01-20");
  });
});
