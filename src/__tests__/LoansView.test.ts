import { describe, it, expect, beforeEach, vi } from "vitest";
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

  it("按还款中/已结清分区并渲染汇总栏、进度条、累计已还与异常角标", async () => {
    summaries = [
      makeLoanSummary({
        loan: makeLoan({ id: "loan-1", name: "住房贷款", initial_principal_cents: 100_000_000 }),
        remaining_principal_cents: 80_000_000,
        paid_principal_cents: 20_000_000,
        paid_interest_cents: 263_500,
        has_anomaly: true,
      }),
      makeLoanSummary({
        loan: makeLoan({
          id: "loan-2",
          name: "已清贷款",
          status: "paid_off",
          initial_principal_cents: 5_000_000,
        }),
        remaining_principal_cents: 0,
        next_due_date: null,
        next_planned_payment_cents: null,
        paid_principal_cents: 5_000_000,
        paid_interest_cents: 100_000,
      }),
    ];
    const wrapper = mount(LoansView);
    await flushPromises();
    const summaryBar = wrapper.find('[data-testid="loan-summary-bar"]');
    expect(summaryBar.exists()).toBe(true);
    expect(summaryBar.text()).toContain("总剩余本金");
    const active = wrapper.find('[data-testid="loan-active-section"]');
    const paidOff = wrapper.find('[data-testid="loan-paid-off-section"]');
    expect(active.exists()).toBe(true);
    expect(paidOff.exists()).toBe(true);
    expect(active.text()).toContain("住房贷款");
    expect(active.text()).toContain("20%");
    expect(active.text()).toContain("累计已还本金");
    expect(active.find('[data-testid="loan-progress-bar"]').exists()).toBe(true);
    expect(paidOff.text()).toContain("已清贷款");
    expect(paidOff.text()).toContain("100%");
    expect(wrapper.find('[data-testid="loan-anomaly-badge"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("对账异常");
  });

  it("空列表显示仿养老模块引导页并可打开记账方式说明弹窗", async () => {
    summaries = [];
    const wrapper = mount(LoansView);
    await flushPromises();
    const guide = wrapper.find('[data-testid="loan-empty-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.text()).toContain("开始建立您的贷款档案");
    expect(wrapper.find('[data-testid="loan-empty-prepare"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-empty-auto"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-empty-footer-note"]').text()).toContain("免息分期");
    await wrapper.find('[data-testid="loan-empty-methodology-btn"]').trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="loan-methodology-modal"]')?.textContent).toContain(
      "了解贷款记账方式",
    );
    expect(bodyQuery('[data-testid="loan-methodology-boundaries"]')?.textContent).toContain(
      "不计算逾期罚息",
    );
  });
});

describe("LoanCreateModal 建档向导", () => {
  it("含建档白话说明；建档方式标签与动态提示正确；切到绑定已有债务路径时出现债务账户字段", async () => {
    const wrapper = mount(LoanCreateModal, { props: { show: true } });
    await flushPromises();
    const modal = bodyQuery('[data-testid="loan-create-modal"]')!;
    expect(modal.textContent).toContain("建档方式");
    expect(bodyQuery('[data-testid="loan-create-mode-hint"]')?.textContent).toContain("新放款贷款");
    expect(bodyQuery('[data-testid="loan-create-method-hint"]')?.textContent).toContain(
      "每月总月供基本固定",
    );
    expect(bodyQuery('[data-testid="loan-create-disbursement-hint"]')?.textContent).toContain(
      "本人银行卡",
    );
    expect(bodyQuery('[data-testid="loan-plain-create"]')?.textContent).toContain(
      "银行卡转出全额月供",
    );
    expect(bodyQuery('[data-testid="loan-create-disbursement-kind"]')).not.toBeNull();
    await chooseSelectOption(wrapper, "loan-create-mode", "bind_existing");
    expect(bodyQuery('[data-testid="loan-create-mode-hint"]')?.textContent).toContain(
      "已有对应债务账户",
    );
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
  it("输入预付本金后经防抖渲染新月供/结清日/省息与剩余期数对比", async () => {
    vi.useFakeTimers();
    try {
      mount(LoanPrepayModal, {
        props: {
          show: true,
          loan: makeLoan(),
          remainingPrincipalCents: 102_000_000,
          settle: false,
        },
      });
      await flushPromises();
      await modalInput("loan-prepay-principal", "loan-prepay-modal").setValue("100000");
      await vi.advanceTimersByTimeAsync(250);
      await flushPromises();
      const preview = bodyQuery('[data-testid="loan-prepay-preview"]');
      expect(bodyQuery('[data-testid="loan-prepay-strategy-hint"]')?.textContent).toContain(
        "缩短还款期限",
      );
      expect(preview?.textContent).toContain("新月供");
      expect(preview?.textContent).toContain("预计省息");
      expect(preview?.textContent).toContain("调整后剩余期数");
      expect(preview?.textContent).toContain("2027-10-20");
    } finally {
      vi.useRealTimers();
    }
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

  it("渲染贷款名、总览进度条、期次表格、空态及顺序约束按钮", async () => {
    detail = makeLoanDetail({
      loan: makeLoan({ initial_principal_cents: 100_000_000 }),
      remaining_principal_cents: 90_000_000,
      occurrences: [
        makeLoanOccurrence({ id: "occ-1", period_number: 1, status: "pending" }),
        makeLoanOccurrence({
          id: "occ-2",
          period_number: 2,
          due_date: "2027-02-20",
          status: "pending",
        }),
      ],
    });
    const wrapper = await mountDetail();
    expect(wrapper.text()).toContain("住房贷款");
    expect(wrapper.text()).toContain("待还");
    expect(wrapper.text()).toContain("2027-01-20");
    expect(wrapper.find('[data-testid="loan-plain-detail-info"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-detail-methodology-btn"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-overview-card"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-detail-progress-bar"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-occurrences-table"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("10%");
    expect(wrapper.text()).toContain("剩余期数");
    expect(wrapper.text()).toContain("预计结清日");
    expect(wrapper.text()).toContain("暂无利率变更记录");
    expect(wrapper.text()).toContain("暂无提前还款记录");
    const payButtons = wrapper.findAll('[data-testid="loan-occ-pay"]');
    expect(payButtons).toHaveLength(2);
    expect((payButtons[0].element as HTMLButtonElement).disabled).toBe(false);
    expect((payButtons[1].element as HTMLButtonElement).disabled).toBe(true);
  });

  it("对账异常时渲染余额偏离详情、动态缺腿标签与一键修复入口", async () => {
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
          { entity_id: "occ-1", period_number: 1, anomalies: ["missing_interest"] },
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
    expect(wrapper.find('[data-testid="loan-balance-deviation-alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-occurrence-anomaly"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-repair-missing-interest"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="loan-revoke-residual"]').text()).toContain("缺利息流水");
    expect(wrapper.text()).toContain("缺利息流水");
  });
});
