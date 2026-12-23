import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import { messageApi } from "@ledger/test-support/message-mock";
import { registerToastSink } from "@ledger/loadable";
import PolicyFormModal from "@/policy/PolicyFormModal.vue";
import type { Policy } from "@ledger/types";
import { componentVm } from "@ledger/test-support/component-vm";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import { makePolicy } from "./factories";

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

function formInput(testid: string): DOMWrapper<HTMLInputElement> {
  const modal = bodyQuery('[data-testid="policy-form-modal"]')!;
  return new DOMWrapper(modal.querySelector(`[data-testid="${testid}"] input`)!);
}

const noPolicy: Policy | null = null;

function setupInvoke() {
  wireInvokeSeam({
    defaults: { list_policies: [], list_policy_stats: [], create_scheduled_transaction: "plan-1" },
    overrides: {
      create_policy: (args) => {
        const { input } = args as { input: { policy_number: string } };
        return Promise.resolve(`policy-new-${input.policy_number}`);
      },
      create_insurer: () => Promise.reject(new Error("unexpected create_insurer")),
    },
  });
}

async function openCreateModal() {
  const wrapper = mount(PolicyFormModal, {
    props: { show: true, editing: noPolicy },
  });
  await flushPromises();
  return wrapper;
}

async function enableAgreement(wrapper: ReturnType<typeof mount>) {
  const toggle = new DOMWrapper(bodyQuery('[data-testid="policy-agreement-toggle"]')!);
  await toggle.trigger("click");
  await flushPromises();
  await formInput("policy-agreement-amount").setValue("3000");
  componentVm(wrapper.findComponent('[data-testid="policy-agreement-account"]')).$emit(
    "update:value",
    "acc-1",
  );
  await flushPromises();
}

beforeEach(async () => {
  setupInvoke();
  await flushPromises();
});

describe("PolicyFormModal 缴费协议区（issue #362 / ADR-0051 决策 2；不挂商户 #713 / ADR-0082）", () => {
  it("协议区可折叠可选：开关默认关，字段组隐藏；开启后可见", async () => {
    await openCreateModal();
    const fields = bodyQuery('[data-testid="policy-agreement-fields"]')!;
    expect(fields.style.display).toBe("none");
    const toggle = new DOMWrapper(bodyQuery('[data-testid="policy-agreement-toggle"]')!);
    await toggle.trigger("click");
    await flushPromises();
    expect(fields.style.display).not.toBe("none");
  });

  it("跳过协议区保存 = 趸交/缴清纯档案：只调 create_policy，不调 create_scheduled_transaction", async () => {
    const wrapper = await openCreateModal();
    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-1",
    );
    await formInput("policy-number").setValue("P2026-300");
    await formInput("policy-product").setValue("车险");
    await componentVm(wrapper.findComponent('[data-testid="policy-start-date"]')).$emit(
      "update:formatted-value",
      "2026-01-01",
    );

    await new DOMWrapper(bodyQuery('[data-testid="policy-save"]')!).trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_policy")).toBe(true);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("开启协议区保存：先建档再创建订阅形态协议，携带保单引用且不挂商户，备注带险种", async () => {
    const wrapper = await openCreateModal();
    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-1",
    );
    await formInput("policy-number").setValue("P2026-301");
    await formInput("policy-product").setValue("重疾险");
    await componentVm(wrapper.findComponent('[data-testid="policy-start-date"]')).$emit(
      "update:formatted-value",
      "2026-01-01",
    );
    await enableAgreement(wrapper);

    await new DOMWrapper(bodyQuery('[data-testid="policy-save"]')!).trigger("click");
    await flushPromises();

    const createPolicyCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_policy")!;
    expect(createPolicyCall).toBeTruthy();
    const planCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(planCall).toBeTruthy();
    expect(planCall![1]).toMatchObject({
      input: {
        kind: "subscription",
        policy_id: "policy-new-P2026-301",
        merchant_id: null,
        amount_cents: 300_000,
        currency_code: "CNY",
        note: "重疾险",
        account_id: "acc-1",
        recurrence_type: "yearly",
        recurrence_interval: 1,
      },
    });
    expect(createPolicyCallTrack()).toBeLessThan(
      mockInvoke.mock.calls.findIndex(([cmd]) => cmd === "create_scheduled_transaction"),
    );
  });

  function createPolicyCallTrack(): number {
    return mockInvoke.mock.calls.findIndex(([cmd]) => cmd === "create_policy");
  }

  it("开启协议区但金额非法：警告且不提交任何请求", async () => {
    const wrapper = await openCreateModal();
    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-1",
    );
    await formInput("policy-number").setValue("P2026-302");
    await formInput("policy-product").setValue("重疾险");
    await componentVm(wrapper.findComponent('[data-testid="policy-start-date"]')).$emit(
      "update:formatted-value",
      "2026-01-01",
    );
    const toggle = new DOMWrapper(bodyQuery('[data-testid="policy-agreement-toggle"]')!);
    await toggle.trigger("click");
    await flushPromises();
    await formInput("policy-agreement-amount").setValue("0");

    await new DOMWrapper(bodyQuery('[data-testid="policy-save"]')!).trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_policy")).toBe(false);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("开启协议区但未选扣款账户：警告且不提交任何请求", async () => {
    const wrapper = await openCreateModal();
    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-1",
    );
    await formInput("policy-number").setValue("P2026-303");
    await formInput("policy-product").setValue("重疾险");
    await componentVm(wrapper.findComponent('[data-testid="policy-start-date"]')).$emit(
      "update:formatted-value",
      "2026-01-01",
    );
    const toggle = new DOMWrapper(bodyQuery('[data-testid="policy-agreement-toggle"]')!);
    await toggle.trigger("click");
    await flushPromises();
    await formInput("policy-agreement-amount").setValue("3000");

    await new DOMWrapper(bodyQuery('[data-testid="policy-save"]')!).trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_policy")).toBe(false);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });
});

describe("PolicyFormModal 防重入（C7）", () => {
  it("保存双击在途：只建档一次", async () => {
    let resolveCreate!: (v: string) => void;
    wireInvokeSeam({
      defaults: { list_policies: [], list_policy_stats: [] },
      overrides: {
        create_policy: () =>
          new Promise<string>((resolve) => {
            resolveCreate = resolve;
          }),
      },
    });
    const wrapper = mount(PolicyFormModal, { props: { show: true, editing: noPolicy } });
    await flushPromises();
    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-1",
    );
    await formInput("policy-number").setValue("P2026-305");
    await formInput("policy-product").setValue("车险");
    componentVm(wrapper.findComponent('[data-testid="policy-start-date"]')).$emit(
      "update:formatted-value",
      "2026-01-01",
    );
    const vm = componentVm(wrapper) as unknown as { save: () => Promise<void> };
    const first = vm.save();
    const second = vm.save();
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_policy")).toHaveLength(1);
    resolveCreate("policy-new-x");
    await Promise.all([first, second]);
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_policy")).toHaveLength(1);
  });
});

describe("PolicyFormModal 软删保司兜底（B8）", () => {
  it("编辑保单的保司已软删：保司选项补入已删保司名并标注已删除，不退化为裸 UUID", async () => {
    wireInvokeSeam({
      defaults: { list_policies: [], list_policy_stats: [], list_scheduled_transactions: [] },
    });
    await useReferenceStore().refresh();
    const reference = useReferenceStore();
    expect(reference.insurers.some((i) => i.id === "ins-del")).toBe(false);
    expect(reference.insurerMap.get("ins-del")?.name).toBe("已删保司");
    const editing = makePolicy({ id: "pol-del-insurer", insurer_id: "ins-del" });
    const wrapper = mount(PolicyFormModal, { props: { show: true, editing } });
    await flushPromises();
    const options = (
      componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$attrs as {
        options: { label: string; value: string }[];
      }
    ).options;
    expect(options).toContainEqual({ label: "已删保司（已删除）", value: "ins-del" });
    expect(options.some((o) => o.value === "ins-1")).toBe(true);
  });
});

describe("PolicyFormModal 新建两步失败文案（#2305）", () => {
  it("第二步缴费协议失败：明示保单已建立、协议未建立、可在编辑页补加，并关闭弹窗避免重复建档", async () => {
    registerToastSink(messageApi);
    wireInvokeSeam({
      defaults: { list_policies: [], list_policy_stats: [] },
      overrides: {
        create_policy: () => Promise.resolve("policy-new-x"),
        create_scheduled_transaction: () => Promise.reject(new Error("协议创建失败")),
      },
    });
    const wrapper = mount(PolicyFormModal, { props: { show: true, editing: noPolicy } });
    await flushPromises();
    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-1",
    );
    await formInput("policy-number").setValue("P2026-304");
    await formInput("policy-product").setValue("车险");
    componentVm(wrapper.findComponent('[data-testid="policy-start-date"]')).$emit(
      "update:formatted-value",
      "2026-01-01",
    );
    await enableAgreement(wrapper);
    await new DOMWrapper(bodyQuery('[data-testid="policy-save"]')!).trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_policy")).toHaveLength(1);
    expect(messageApi.error).toHaveBeenCalledWith(
      expect.stringContaining("保单已建立、协议未建立，可在编辑页补加"),
    );
    expect(messageApi.error).toHaveBeenCalledWith(expect.stringContaining("协议创建失败"));
    expect(wrapper.emitted("update:show")).toContainEqual([false]);
  });
});

describe("PolicyFormModal 保单弹窗排版统一（issue #636 / spec #630）", () => {
  function expectModalCard(width: string) {
    const cards = [...document.querySelectorAll<HTMLElement>(".n-card")];
    expect(cards, "当前应恰有一个弹窗卡片").toHaveLength(1);
    expect(cards[0].style.width).toBe(width);
    expect(cards[0].classList.contains("n-card--bordered")).toBe(false);
  }

  it("表单弹窗卡片宽度归 md 档（480px）且默认无边框", async () => {
    await openCreateModal();
    expectModalCard("480px");
  });

  it("保司新名称回车新建有 hint；保额/每期保费 placeholder 已去「（元）」改币种口径（#2309）", async () => {
    await openCreateModal();
    const modal = bodyQuery('[data-testid="policy-form-modal"]')!;
    expect(modal.textContent).toContain("输入新保司名称并回车即可新建");
    expect(
      modal.querySelector('[data-testid="policy-coverage"] input')!.getAttribute("placeholder"),
    ).toBe("保额（可选）");
    expect(
      modal
        .querySelector('[data-testid="policy-agreement-amount"] input')!
        .getAttribute("placeholder"),
    ).toBe("每期保费");
    const toggle = new DOMWrapper(modal.querySelector('[data-testid="policy-agreement-toggle"]')!);
    await toggle.trigger("click");
    await flushPromises();
    expect(modal.textContent).toContain("不挂商户");
    expect(modal.textContent).toContain("起始日即首期");
  });

  it("协议开关提示为表单下方段落式说明，无内联 opacity 挤占开关行", async () => {
    await openCreateModal();
    const modal = bodyQuery('[data-testid="policy-form-modal"]')!;
    const hint = modal.querySelector<HTMLElement>(".form-hint");
    expect(hint?.textContent).toContain("订阅形态缴费协议");
    const toggleRow = modal
      .querySelector('[data-testid="policy-agreement-toggle"]')!
      .closest(".n-form-item")!;
    expect(toggleRow.querySelector('span[style*="opacity"]')).toBeNull();
  });

  it("保额币种：清空保额后重填时自动回填默认币种，保存入参携带该币种（#11）", async () => {
    const wrapper = await openCreateModal();
    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-1",
    );
    await formInput("policy-number").setValue("P2026-311");
    await formInput("policy-product").setValue("车险");
    await componentVm(wrapper.findComponent('[data-testid="policy-start-date"]')).$emit(
      "update:formatted-value",
      "2026-01-01",
    );
    const coverage = formInput("policy-coverage");
    await coverage.setValue("1000");
    await flushPromises();
    await coverage.setValue("");
    await flushPromises();
    await coverage.setValue("2000");
    await flushPromises();
    await new DOMWrapper(bodyQuery('[data-testid="policy-save"]')!).trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_policy");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: {
        coverage_amount_cents: 200_000,
        coverage_currency_code: useAppStore().defaultCurrency,
      },
    });
  });

  it("脏态取消拦截：改动字段后点取消不关闭弹窗（#16）", async () => {
    const wrapper = await openCreateModal();
    await formInput("policy-product").setValue("已改险种");
    await flushPromises();
    const cancelBtn = [
      ...bodyQuery('[data-testid="policy-form-modal"]')!.querySelectorAll("button"),
    ].find((b) => b.textContent === "取消")!;
    cancelBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    expect(wrapper.emitted("update:show") ?? []).toHaveLength(0);
  });

  it("未改动时取消直接关闭（#16）", async () => {
    const wrapper = await openCreateModal();
    const cancelBtn = [
      ...bodyQuery('[data-testid="policy-form-modal"]')!.querySelectorAll("button"),
    ].find((b) => b.textContent === "取消")!;
    cancelBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    expect(wrapper.emitted("update:show")).toEqual([[false]]);
  });

  it("保额非法文本字段错误红显（#14）", async () => {
    await openCreateModal();
    const coverage = formInput("policy-coverage");
    await coverage.setValue("abc");
    await coverage.trigger("blur");
    await flushPromises();
    const root = (coverage.element as HTMLElement).closest(".n-input")!;
    expect(root.classList.contains("n-input--error-status")).toBe(true);
    expect((coverage.element as HTMLInputElement).getAttribute("inputmode")).toBe("decimal");
  });

  it("保额币种选择器与金额框间距 8px（#11）", async () => {
    await openCreateModal();
    const modal = bodyQuery('[data-testid="policy-form-modal"]')!;
    const select = modal.querySelector('[data-testid="policy-coverage-currency"]') as HTMLElement;
    expect(select.getAttribute("style") ?? "").toContain("margin-left: 8px");
  });
});
