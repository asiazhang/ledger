import { describe, it, expect, beforeEach } from "vitest";
import { NSelect } from "naive-ui";
import { wireInvokeSeam, lastInvokeArgs } from "@ledger/test-support/invoke-mock";
import { messageCalls, resetMessageApi } from "@ledger/test-support/message-mock";
import { findBodyButtonByTestId } from "@ledger/test-support/dom";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import LoansView from "@/views/LoansView.vue";
import LoanDetailView from "@/views/LoanDetailView.vue";
import LoanCreateModal from "@/loan/LoanCreateModal.vue";
import LoanPayModal from "@/loan/LoanPayModal.vue";
import LoanPrepayModal from "@/loan/LoanPrepayModal.vue";
import { routes } from "@/router";
import { makeLoan, makeLoanDetail, makeLoanOccurrence, makeLoanSummary } from "./factories";
import type { PrepaymentPreview } from "@ledger/types";

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

function modalInput(testid: string, rootTestid: string): DOMWrapper<HTMLInputElement> {
  const modal = bodyQuery(`[data-testid="${rootTestid}"]`)!;
  return new DOMWrapper<HTMLInputElement>(modal.querySelector(`[data-testid="${testid}"] input`)!);
}

async function chooseSelectOption(
  root: ReturnType<typeof mount>,
  testid: string,
  value: string,
): Promise<void> {
  const target = root
    .findAllComponents(NSelect)
    .find((c) => c.attributes("data-testid") === testid)!;
  await target.vm.$emit("update:value", value);
  await target.vm.$emit("update:modelValue", value);
  await flushPromises();
}

let summaries: ReturnType<typeof makeLoanSummary>[];
let detail: ReturnType<typeof makeLoanDetail>;
const invokeLog: Array<{ cmd: string; args: Record<string, unknown> }> = [];

beforeEach(() => {
  resetMessageApi();
  invokeLog.length = 0;
  summaries = [makeLoanSummary()];
  detail = makeLoanDetail();
  wireInvokeSeam({
    overrides: {
      list_loans: () => Promise.resolve(summaries),
      get_loan: () => Promise.resolve(detail),
      list_currencies: () =>
        Promise.resolve([{ code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 }]),
      preview_create_loan: (args?: Record<string, unknown>) => {
        invokeLog.push({ cmd: "preview_create_loan", args: args ?? {} });
        return Promise.resolve({
          first_payment_cents: 8_763_500,
          first_principal_cents: 8_500_000,
          first_interest_cents: 263_500,
          first_due_date: "2027-01-20",
          total_interest_cents: 1_200_000,
          total_payment_cents: 103_200_000,
          periods: 12,
        });
      },
      create_loan: (args?: Record<string, unknown>) => {
        invokeLog.push({ cmd: "create_loan", args: args ?? {} });
        return Promise.resolve({
          loan_id: "loan-new",
          debt_account_id: "debt-1",
          discrepancy: null,
          disbursement_tx_id: null,
        });
      },
      pay_occurrence: (args?: Record<string, unknown>) => {
        invokeLog.push({ cmd: "pay_occurrence", args: args ?? {} });
        return Promise.resolve({
          occurrence_id: "occ-1",
          payment_tx_id: "tx-1",
          interest_tx_id: "tx-2",
          payment_cents: 8_700_000,
          interest_cents: 260_000,
          principal_cents: 8_440_000,
        });
      },
      preview_prepayment: (args?: Record<string, unknown>) => {
        invokeLog.push({ cmd: "preview_prepayment", args: args ?? {} });
        const payload: PrepaymentPreview = {
          new_payment_cents: 7_900_000,
          new_end_date: "2027-10-20",
          remaining_periods: 10,
          required_periods: 10,
          shorten_term_valid: true,
          total_interest_after_cents: 900_000,
          interest_saved_vs_now_cents: 300_000,
          new_balance_cents: 92_000_000,
          current_total_interest_cents: 1_200_000,
        };
        return Promise.resolve(payload);
      },
    },
  });
});

describe("LoansView 贷款列表", () => {
  it("挂载即拉取：渲染名称、剩余本金、利率、方式与下次还款", async () => {
    const wrapper = mount(LoansView);
    await flushPromises();
    expect(wrapper.text()).toContain("住房贷款");
    expect(wrapper.text()).toContain("剩余本金");
    expect(wrapper.text()).toContain("3.10%");
    expect(wrapper.text()).toContain("等额本息");
    expect(wrapper.text()).toContain("2027-01-20");
    expect(wrapper.text()).toContain("还款中");
  });

  it("按还款中/已结清分区并渲染累计已还与异常角标", async () => {
    summaries = [
      makeLoanSummary({
        paid_principal_cents: 8_500_000,
        paid_interest_cents: 263_500,
        has_anomaly: true,
      }),
      makeLoanSummary({
        loan: makeLoan({ id: "loan-2", name: "已清贷款", status: "paid_off" }),
        remaining_principal_cents: 0,
        next_due_date: null,
        next_planned_payment_cents: null,
        paid_principal_cents: 5_000_000,
        paid_interest_cents: 100_000,
      }),
    ];
    const wrapper = mount(LoansView);
    await flushPromises();
    const active = wrapper.find('[data-testid="loan-active-section"]');
    const paidOff = wrapper.find('[data-testid="loan-paid-off-section"]');
    expect(active.exists()).toBe(true);
    expect(paidOff.exists()).toBe(true);
    expect(active.text()).toContain("住房贷款");
    expect(active.text()).toContain("累计已还本金");
    expect(paidOff.text()).toContain("已清贷款");
    expect(wrapper.find('[data-testid="loan-anomaly-badge"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("对账异常");
  });

  it("空列表显示空态引导", async () => {
    summaries = [];
    const wrapper = mount(LoansView);
    await flushPromises();
    expect(wrapper.text()).toContain("还没有贷款档案");
  });
});

describe("LoanCreateModal 建档向导", () => {
  it("含建档白话说明；切到绑定已有债务路径时出现债务账户字段", async () => {
    const wrapper = mount(LoanCreateModal, { props: { show: true } });
    await flushPromises();
    expect(bodyQuery('[data-testid="loan-plain-create"]')?.textContent).toContain(
      "银行卡转出全额月供",
    );
    expect(bodyQuery('[data-testid="loan-create-disbursement-kind"]')).not.toBeNull();
    await chooseSelectOption(wrapper, "loan-create-mode", "bind_existing");
    expect(bodyQuery('[data-testid="loan-create-debt-account"]')).not.toBeNull();
    expect(bodyQuery('[data-testid="loan-create-disbursement-kind"]')).toBeNull();
  });

  it("空名称时校验拦截且不调用 create_loan", async () => {
    mount(LoanCreateModal, { props: { show: true } });
    await flushPromises();
    await findBodyButtonByTestId("loan-create-submit")!.trigger("click");
    await flushPromises();
    expect(invokeLog.some((entry) => entry.cmd === "create_loan")).toBe(false);
    expect(messageCalls().some((c) => c.method === "warning")).toBe(true);
  });

  it("填写完整后预览调用 preview_create_loan 并渲染首期与总利息", async () => {
    mount(LoanCreateModal, { props: { show: true } });
    await flushPromises();
    await modalInput("loan-create-rate", "loan-create-modal").setValue("3.10");
    await modalInput("loan-create-periods", "loan-create-modal").setValue("12");
    await modalInput("loan-create-repayment-day", "loan-create-modal").setValue("20");
    await modalInput("loan-create-principal", "loan-create-modal").setValue("1020000");
    const modal = bodyQuery('[data-testid="loan-create-modal"]')!;
    const dateInput = new DOMWrapper<HTMLInputElement>(
      modal.querySelector('[data-testid="loan-create-first-date"] input')!,
    );
    await dateInput.setValue("2027-01-20");
    await findBodyButtonByTestId("loan-create-preview")!.trigger("click");
    await flushPromises();
    expect(invokeLog.some((entry) => entry.cmd === "preview_create_loan")).toBe(true);
    const result = bodyQuery('[data-testid="loan-create-preview-result"]');
    expect(result?.textContent).toContain("首期预计");
    expect(result?.textContent).toContain("总利息预计");
  });
});

describe("LoanPayModal 确认还款", () => {
  it("含还款白话说明；微调金额以 payload 提交", async () => {
    mount(LoanPayModal, { props: { show: true, occurrence: makeLoanOccurrence() } });
    await flushPromises();
    expect(bodyQuery('[data-testid="loan-plain-pay"]')?.textContent).toContain("全额月供");
    await modalInput("loan-pay-payment", "loan-pay-modal").setValue("87000");
    await modalInput("loan-pay-interest", "loan-pay-modal").setValue("2600");
    await findBodyButtonByTestId("loan-pay-submit")!.trigger("click");
    await flushPromises();
    const args = lastInvokeArgs("pay_occurrence");
    expect(args["id"]).toBe("occ-1");
    const input = args["input"] as Record<string, unknown>;
    expect(input["actual_payment_cents"]).toBe(8_700_000);
    expect(input["actual_interest_cents"]).toBe(260_000);
  });

  it("利息大于月供时校验拦截且不调用 pay_occurrence", async () => {
    mount(LoanPayModal, { props: { show: true, occurrence: makeLoanOccurrence() } });
    await flushPromises();
    await modalInput("loan-pay-payment", "loan-pay-modal").setValue("100");
    await modalInput("loan-pay-interest", "loan-pay-modal").setValue("200");
    await findBodyButtonByTestId("loan-pay-submit")!.trigger("click");
    await flushPromises();
    expect(invokeLog.some((entry) => entry.cmd === "pay_occurrence")).toBe(false);
  });
});

describe("LoanPrepayModal 预览对比", () => {
  it("输入预付本金后渲染新月供/结清日/省息对比", async () => {
    mount(LoanPrepayModal, {
      props: { show: true, loan: makeLoan(), remainingPrincipalCents: 102_000_000, settle: false },
    });
    await flushPromises();
    await modalInput("loan-prepay-principal", "loan-prepay-modal").setValue("100000");
    await flushPromises();
    const preview = bodyQuery('[data-testid="loan-prepay-preview"]');
    expect(preview?.textContent).toContain("新月供");
    expect(preview?.textContent).toContain("预计省息");
    expect(preview?.textContent).toContain("2027-10-20");
  });
});

describe("LoanDetailView 贷款详情", () => {
  async function mountDetail(): Promise<ReturnType<typeof mount>> {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push("/loans/loan-1");
    await router.isReady();
    const wrapper = mount(LoanDetailView, { global: { plugins: [router] } });
    await flushPromises();
    return wrapper;
  }

  it("渲染贷款名、期次行与详情白话说明及总览", async () => {
    const wrapper = await mountDetail();
    expect(wrapper.text()).toContain("住房贷款");
    expect(wrapper.text()).toContain("待还");
    expect(wrapper.text()).toContain("2027-01-20");
    expect(wrapper.find('[data-testid="loan-plain-detail"]').text()).toContain(
      "贷款余额等于银行 App 显示的剩余本金",
    );
    expect(wrapper.text()).toContain("剩余期数");
    expect(wrapper.text()).toContain("预计结清日");
  });

  it("对账异常时渲染角标与一键修复入口", async () => {
    detail = makeLoanDetail({
      occurrences: [
        makeLoanOccurrence({
          status: "paid",
          actual_payment_cents: 8_763_500,
          actual_interest_cents: 263_500,
        }),
      ],
      reconciliation: {
        loan_id: "loan-1",
        anomalous_occurrences: [
          { entity_id: "occ-1", period_number: 1, anomalies: ["missing_transfer"] },
        ],
        anomalous_prepayments: [],
        debt_balance_cents: -93_236_500,
        pending_principal_cents: 93_500_000,
        balance_deviation_cents: 263_500,
        balance_deviates: true,
      },
    });
    const wrapper = await mountDetail();
    expect(wrapper.find('[data-testid="loan-detail-anomaly-badge"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-occurrence-anomaly"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-repair-missing-transfer"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("缺月供流水");
  });
});
