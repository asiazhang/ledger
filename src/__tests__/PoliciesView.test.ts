import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { assertTableScrollXAtAllTiers } from "@ledger/test-support/mobile-scroll-x";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import { NPopconfirm } from "naive-ui";
import PoliciesView from "@/views/PoliciesView.vue";
import PolicyFormModal from "@/policy/PolicyFormModal.vue";
import { makePolicy, makePolicyStats } from "./factories";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import type { Insurer, Policy, PolicyStats } from "@ledger/types";
import { componentVm } from "@ledger/test-support/component-vm";
import { hoverTipText } from "@ledger/test-support/tooltip";
import NoteCopyButton from "@ledger/ui-kit/NoteCopyButton.vue";

const cny = refCurrencies[0];

const mockRoute = { query: {} as Record<string, string> };
const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRoute: () => mockRoute,
  useRouter: () => ({ push: pushMock }),
}));

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

const mockInsurers: Insurer[] = [
  {
    id: "ins-1",
    name: "平安保险",
    is_deleted: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
  },
  {
    id: "ins-2",
    name: "太平洋保险",
    is_deleted: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
  },
];

function basePolicy(over: Partial<Policy> = {}): Policy {
  return makePolicy({ id: "policy-1", ...over });
}

let policies: Policy[];
let policyStats: PolicyStats[];

function baseStats(policy: Policy): PolicyStats {
  return makePolicyStats({
    policy_id: policy.id,
    total_paid_native_cents: 600_000,
    total_inflow_native_cents: 50_000,
    next_charge_date: "2027-01-01",
    is_expired: policy.end_date !== null && policy.end_date < "2026-06-01",
  });
}

function setupInvoke() {
  wireInvokeSeam({
    overrides: {
      list_insurers: mockInsurers,
      list_policies: () => policies.filter((p) => !p.is_deleted),
      list_policy_stats: () =>
        policyStats.filter((s) => policies.some((p) => p.id === s.policy_id && !p.is_deleted)),
      create_policy: (args) => {
        const { input } = args as { input: { policy_number: string; insurer_id: string } };
        const id = `policy-new-${input.policy_number}`;
        policies = [
          ...policies,
          basePolicy({
            id,
            ...input,
            coverage_amount_cents: null,
            coverage_currency_code: null,
            end_date: null,
          }),
        ];
        return id;
      },
      create_insurer: (args) => {
        const { input } = args as { input: { name: string } };
        const id = `ins-new-${input.name}`;
        mockInsurers.push({
          id,
          name: input.name,
          is_deleted: false,
          updated_at: "",
          version: 1,
          device_id: "test",
        });
        return id;
      },
      create_merchant: () => Promise.reject(new Error("unexpected create_merchant")),
      update_policy: (args) => {
        const { id, input } = args as { id: string; input: Partial<Policy> };
        policies = policies.map((p) => (p.id === id ? { ...p, ...input } : p));
      },
      delete_policy: (args) => {
        const { id } = args as { id: string };
        policies = policies.map((p) => (p.id === id ? { ...p, is_deleted: true } : p));
      },
    },
  });
}

beforeEach(async () => {
  mockRoute.query = {};
  policies = [basePolicy()];
  policyStats = [baseStats(policies[0])];
  setupInvoke();
  if (Element.prototype.scrollIntoView) vi.mocked(Element.prototype.scrollIntoView).mockClear();
  await flushPromises();
});

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(Element.prototype.scrollIntoView).mockClear();
});

type ViewWrapper = ReturnType<typeof mount>;

function saveButton(): DOMWrapper<HTMLElement> {
  return new DOMWrapper(bodyQuery('[data-testid="policy-save"]'));
}

function formInput(testid: string): DOMWrapper<HTMLInputElement> {
  const modal = bodyQuery('[data-testid="policy-form-modal"]')!;
  return new DOMWrapper(modal.querySelector(`[data-testid="${testid}"] input`));
}

function setDate(wrapper: ViewWrapper, testid: string, value: string | null) {
  componentVm(wrapper.findComponent(`[data-testid="${testid}"]`)).$emit(
    "update:formatted-value",
    value,
  );
}

describe("PoliciesView 保单列表（issue #360）", () => {
  it("渲染列表：保司名 / 险种 / 保单号 / 保障期间 / 状态 / 保额", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain("平安保险");
    expect(text).toContain("重疾险");
    expect(text).toContain("P2026-001");
    expect(text).toContain("2024-01-01 ~ 2036-01-01");
    expect(text).toContain("保障中");
    expect(text).toContain(formatAmount(30_000_000, cny));
    for (const id of ["policy-coverage-info", "policy-paid-info", "policy-inflow-info"]) {
      expect(wrapper.find(`[data-testid="${id}"]`).exists(), id).toBe(true);
    }
    const coverageTip = await hoverTipText(wrapper.find('[data-testid="policy-coverage-info"]'));
    expect(coverageTip).toContain("不计入净资产");
    expect(coverageTip).toContain("不是现金价值");
  });

  it("止日为空显示「长期」；止日已过显示「已到期」", async () => {
    policies = [
      basePolicy({ id: "p-1", end_date: null }),
      basePolicy({ id: "p-2", end_date: "2020-01-01" }),
    ];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain("2024-01-01 ~ 长期");
    expect(text).toContain("已到期");
    expect(text).toContain("保障中");
  });

  it("空列表显示建档引导", async () => {
    policies = [];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.find('[data-testid="policy-empty-guide"]').text()).toContain("暂无保单");
  });

  it("点击删除并确认：delete_policy 收到对应 id，列表移除（软删不进列表）", async () => {
    policies = [basePolicy(), basePolicy({ id: "p-2", policy_number: "P2026-002" })];
    const wrapper = mount(PoliciesView);
    await flushPromises();

    await wrapper.find('[data-testid="policy-delete-policy-1"]').trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "delete_policy")).toBe(false);

    wrapper.findComponent(NPopconfirm).vm.$emit("positiveClick");
    await flushPromises();

    const deleteCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "delete_policy");
    expect(deleteCalls).toHaveLength(1);
    expect((deleteCalls[0][1] as { id: string }).id).toBe("policy-1");
    expect(wrapper.text()).not.toContain("P2026-001");
    expect(wrapper.text()).toContain("P2026-002");
  });
});

describe("PoliciesView 新建保单", () => {
  it("打开新建弹窗，完整填写并保存：create_policy 收到归一化入参，弹窗关闭", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    await wrapper.find('[data-testid="policy-new"]').trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="policy-form-modal"]')).not.toBeNull();

    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "ins-2",
    );
    await flushPromises();
    await formInput("policy-number").setValue("P2026-100");
    await formInput("policy-product").setValue("医疗险");
    setDate(wrapper, "policy-start-date", "2026-03-01");
    setDate(wrapper, "policy-end-date", "2031-03-01");
    await formInput("policy-coverage").setValue("100000");
    await formInput("policy-note").setValue("百万医疗");

    await saveButton().trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_policy");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: {
        insurer_id: "ins-2",
        policy_number: "P2026-100",
        product_name: "医疗险",
        start_date: "2026-03-01",
        end_date: "2031-03-01",
        coverage_amount_cents: 10_000_000,
        note: "百万医疗",
      },
    });
    expect(wrapper.findComponent(PolicyFormModal).emitted("update:show")).toContainEqual([false]);
  });

  it("保司输入新名称：create_insurer 即建后携带新 id（同库同名一致）", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    await wrapper.find('[data-testid="policy-new"]').trigger("click");
    await flushPromises();

    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "人保健康",
    );
    await flushPromises();
    await formInput("policy-number").setValue("P2026-200");
    await formInput("policy-product").setValue("意外险");
    setDate(wrapper, "policy-start-date", "2026-04-01");

    await saveButton().trigger("click");
    await flushPromises();

    const insurerCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_insurer");
    expect(insurerCall).toBeTruthy();
    expect((insurerCall![1] as { input: { name: string } }).input.name).toBe("人保健康");
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_policy");
    expect(call![1]).toMatchObject({ input: { insurer_id: "ins-new-人保健康" } });
  });

  it("保司输入文本精确命中在用保司名：按名复用既有 id，不即建（全库同名一致）", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    await wrapper.find('[data-testid="policy-new"]').trigger("click");
    await flushPromises();

    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "平安保险",
    );
    await flushPromises();
    await formInput("policy-number").setValue("P2026-400");
    await formInput("policy-product").setValue("重疾险");
    setDate(wrapper, "policy-start-date", "2026-06-01");

    await saveButton().trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_insurer")).toBe(false);
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_policy");
    expect(call![1]).toMatchObject({ input: { insurer_id: "ins-1" } });
  });

  it("止日留空保存为 null（长期/终身）；保额缺省币种一并存空", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    await wrapper.find('[data-testid="policy-new"]').trigger("click");
    await flushPromises();

    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "mer-1",
    );
    await flushPromises();
    await formInput("policy-number").setValue("P2026-300");
    await formInput("policy-product").setValue("终身寿险");
    setDate(wrapper, "policy-start-date", "2026-05-01");

    await saveButton().trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_policy");
    expect(call![1]).toMatchObject({
      input: { end_date: null, coverage_amount_cents: null, coverage_currency_code: null },
    });
  });

  it("必填校验：保单号为空不发起 create_policy，弹窗不关", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    await wrapper.find('[data-testid="policy-new"]').trigger("click");
    await flushPromises();

    componentVm(wrapper.findComponent('[data-testid="policy-insurer"]')).$emit(
      "update:value",
      "mer-1",
    );
    await flushPromises();

    await saveButton().trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_policy")).toBe(false);
    expect(wrapper.findComponent(PolicyFormModal).emitted("update:show") ?? []).not.toContainEqual([
      false,
    ]);
  });
});

describe("PoliciesView 保单视角统计（issue #363）", () => {
  it("列表展示实时推导统计：累计已缴/累计流入/下期扣款日（本位币同源快照）", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain("累计已缴");
    expect(text).toContain(formatAmount(600_000, cny));
    expect(text).toContain(formatAmount(50_000, cny));
    expect(text).toContain("2027-01-01");
  });

  it("无活跃协议（下期扣款日 null）显示占位，不显示日期", async () => {
    policyStats = [baseStats(policies[0]!)];
    policyStats[0] = { ...policyStats[0]!, next_charge_date: null };
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.text()).not.toContain("2027-01-01");
  });

  it("到期徽标消费统计同源推导（is_expired=true → 已到期，止日未到也生效）", async () => {
    policies = [basePolicy({ id: "p-1", end_date: "2999-01-01" })];
    policyStats = [makePolicyStats({ policy_id: "p-1", is_expired: true })];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.text()).toContain("已到期");
  });

  it("统计行缺失（加载窗口）回落本地到期推导，统计列显示占位", async () => {
    policies = [basePolicy({ id: "p-1", end_date: "2020-01-01" })];
    policyStats = [];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.text()).toContain("已到期");
    expect(wrapper.text()).toContain("—");
  });
});

describe("PoliciesView 编辑保单", () => {
  it("编辑弹窗（详情）展示保单视角统计摘要：已缴/流入/下期扣款（issue #363）", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();

    await wrapper.find('[data-testid="policy-edit-policy-1"]').trigger("click");
    await flushPromises();
    const summary = bodyQuery('[data-testid="policy-stats-summary"]')!;
    expect(summary.textContent).toContain("累计已缴保费");
    expect(summary.textContent).toContain(formatAmount(600_000, cny));
    expect(summary.textContent).toContain(formatAmount(50_000, cny));
    expect(summary.textContent).toContain("2027-01-01");
    expect(summary.textContent).toContain("到期状态");
    expect(summary.textContent).toContain("保障中");
  });

  it("编辑弹窗到期态摘要：止日为空显示长期/终身（永不判到期）", async () => {
    policies = [basePolicy({ id: "p-1", end_date: null })];
    policyStats = [makePolicyStats({ policy_id: "p-1", is_expired: false })];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    await wrapper.find('[data-testid="policy-edit-p-1"]').trigger("click");
    await flushPromises();
    const summary = bodyQuery('[data-testid="policy-stats-summary"]')!;
    expect(summary.textContent).toContain("长期/终身");
  });

  it("点编辑打开弹窗并预填当前行字段，保存走 update_policy 且携带 id 与保司", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();

    await wrapper.find('[data-testid="policy-edit-policy-1"]').trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="policy-form-modal"]')).not.toBeNull();

    expect(formInput("policy-number").element.value).toBe("P2026-001");
    expect(formInput("policy-product").element.value).toBe("重疾险");
    expect(formInput("policy-coverage").element.value).toBe("300000");
    const pickers = wrapper
      .findComponent(PolicyFormModal)
      .findAllComponents('[data-testid="policy-start-date"], [data-testid="policy-end-date"]');
    expect(pickers.length).toBe(2);

    await formInput("policy-number").setValue("P-EDITED");
    await saveButton().trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "update_policy");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      id: "policy-1",
      input: { policy_number: "P-EDITED", insurer_id: "ins-1" },
    });
  });
});

describe("PoliciesView 来源跳转落点（issue #706）", () => {
  it("focus 在场：列表渲染后对应行获得高亮类，行锚点 data-policy-id 恒在", async () => {
    policies = [basePolicy({ id: "p-1" }), basePolicy({ id: "p-2", policy_number: "P2026-002" })];
    mockRoute.query = { focus: "p-2" };
    const wrapper = mount(PoliciesView);
    await flushPromises();

    const rows = wrapper.findAll("tr[data-policy-id]");
    expect(rows.map((r) => r.attributes("data-policy-id"))).toEqual(["p-1", "p-2"]);
    expect(rows[0].classes()).not.toContain("policy-row-focus");
    expect(rows[1].classes()).toContain("policy-row-focus");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("无 focus：全部行无高亮（安全空转）", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.findAll("tr.policy-row-focus").length).toBe(0);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("读一次语义：消费后 query 变化（页签切换 replace 保留残留 focus 场景）不重新高亮", async () => {
    policies = [basePolicy({ id: "p-1" }), basePolicy({ id: "p-9", policy_number: "P2026-009" })];
    mockRoute.query = { focus: "p-1" };
    const wrapper = mount(PoliciesView);
    await flushPromises();

    mockRoute.query = { tab: "policies", focus: "p-9" };
    await flushPromises();
    const highlighted = wrapper.findAll("tr.policy-row-focus");
    expect(highlighted.length).toBe(1);
    expect(highlighted[0].attributes("data-policy-id")).toBe("p-1");
  });
});

describe("PoliciesView 移动档横向滚动下限（issue #849 / ADR-0088 决策 11 票⑨）", () => {
  it("全列声明 width/minWidth 且 scroll-x = 列宽总和下限，手机/平板横屏/桌面三档均生效", async () => {
    await assertTableScrollXAtAllTiers(() => mount(PoliciesView), 1300);
  });
});

describe("PoliciesView 列表细节打磨（#2303）", () => {
  it("30 天内到期显示 warning 标签与剩余天数；超出 30 天仍为保障中", async () => {
    const { dayOffsetStr, todayStr } = await import("@ledger/utils/date");
    const soon = basePolicy({
      id: "p-soon",
      policy_number: "P-SOON",
      end_date: dayOffsetStr(todayStr(), 10),
    });
    const far = basePolicy({
      id: "p-far",
      policy_number: "P-FAR",
      end_date: dayOffsetStr(todayStr(), 90),
    });
    policies = [soon, far];
    policyStats = [baseStats(soon), baseStats(far)];
    policyStats.forEach((s) => (s.is_expired = false));
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.text()).toContain("还剩 10 天");
    expect(wrapper.text()).toContain("保障中");
    const { NTag } = await import("naive-ui");
    const soonTag = wrapper.findAllComponents(NTag).find((tag) => tag.text() === "还剩 10 天");
    expect(soonTag).toBeDefined();
    expect(soonTag!.props("type")).toBe("warning");
  });

  it("当天到期显示「今天到期」warning 标签", async () => {
    const { todayStr } = await import("@ledger/utils/date");
    policies = [basePolicy({ id: "p-today", end_date: todayStr() })];
    policyStats = [baseStats(policies[0]!)];
    policyStats[0]!.is_expired = false;
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.text()).toContain("今天到期");
    expect(wrapper.find("tbody tr").text()).not.toContain("已到期");
  });

  it("已到期标签为 default 类型与临期 warning 区分（#18）", async () => {
    const { NTag } = await import("naive-ui");
    policies = [basePolicy({ id: "p-exp", end_date: "2020-01-01" })];
    policyStats = [baseStats(policies[0]!)];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const tag = wrapper.findAllComponents(NTag).find((t) => t.text() === "已到期")!;
    expect(tag.props("type")).toBe("default");
  });

  it("到期日列头可排序（最早到期在前需两次点击升序，与 naive 首击降序一致）", async () => {
    const late = basePolicy({ id: "p-late", policy_number: "P-LATE", end_date: "2030-01-01" });
    const early = basePolicy({ id: "p-early", policy_number: "P-EARLY", end_date: "2027-01-01" });
    policies = [early, late];
    policyStats = [baseStats(early), baseStats(late)];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const th = wrapper.findAll("th").find((el) => el.text().includes("状态"))!;
    await th.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("P-LATE");
    await th.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("P-EARLY");
  });

  it("到期日排序升序：无止日（长期）保单恒置底，不再以 0000-01-01 反排最前（#9）", async () => {
    const lifetime = basePolicy({ id: "p-life", policy_number: "P-LIFE", end_date: null });
    const early = basePolicy({ id: "p-early", policy_number: "P-EARLY", end_date: "2027-01-01" });
    policies = [lifetime, early];
    policyStats = [baseStats(lifetime), baseStats(early)];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const th = wrapper.findAll("th").find((el) => el.text().includes("状态"))!;
    await th.trigger("click");
    await flushPromises();
    await th.trigger("click");
    await flushPromises();
    const rows = wrapper.findAll("tbody tr");
    expect(rows[0]!.text()).toContain("P-EARLY");
    expect(rows[rows.length - 1]!.text()).toContain("P-LIFE");
  });

  it("搜索与状态分段筛选：摘要计数、按词过滤、按状态过滤（#17/#19）", async () => {
    const { NRadioGroup } = await import("naive-ui");
    policies = [
      basePolicy({ id: "p-1", policy_number: "P-ACTIVE", end_date: "2030-01-01" }),
      basePolicy({ id: "p-2", policy_number: "P-OLD", end_date: "2020-01-01" }),
    ];
    policyStats = [baseStats(policies[0]!), baseStats(policies[1]!)];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    expect(wrapper.find('[data-testid="policy-summary"]').text()).toContain("2 份保单");
    const search = wrapper.find('[data-testid="policy-search"] input');
    await search.setValue("P-OLD");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    expect(wrapper.find("tbody tr").text()).toContain("P-OLD");
    await search.setValue("");
    await flushPromises();
    componentVm(wrapper.findComponent(NRadioGroup)).$emit("update:value", "expired");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    expect(wrapper.find("tbody tr").text()).toContain("P-OLD");
  });

  it("管理保险公司次级入口直达 insurers 路由（#17）", async () => {
    pushMock.mockClear();
    const wrapper = mount(PoliciesView);
    await flushPromises();
    await wrapper.find('[data-testid="policy-manage-insurers"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "insurers" });
  });

  it("累计已缴可排序（#20）", async () => {
    policies = [
      basePolicy({ id: "p-low", policy_number: "P-LOW" }),
      basePolicy({ id: "p-high", policy_number: "P-HIGH" }),
    ];
    const low = baseStats(policies[0]!);
    low.total_paid_native_cents = 100;
    const high = baseStats(policies[1]!);
    high.total_paid_native_cents = 999_900;
    policyStats = [low, high];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const th = wrapper.findAll("th").find((el) => el.text().includes("累计已缴"))!;
    await th.trigger("click");
    await flushPromises();
    await th.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("P-LOW");
  });

  it("保单号列带显式复制按钮与省略提示（#15）", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const copyBtn = wrapper.findComponent(NoteCopyButton);
    expect(copyBtn.exists()).toBe(true);
    expect(copyBtn.props("note")).toBe("P2026-001");
    expect(wrapper.find(".n-ellipsis").exists()).toBe(true);
  });

  it("数值列右对齐且等宽数字（#14）", async () => {
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const numericCells = wrapper
      .findAll("tbody tr td")
      .filter(
        (td) =>
          td.classes().includes("tabular-nums") &&
          td.classes().includes("n-data-table-td--right-align"),
      );
    expect(numericCells.length).toBeGreaterThanOrEqual(3);
  });

  it("下期扣款日排序升序：无协议（无统计）保单恒置底（#9）", async () => {
    const noPlan = basePolicy({ id: "p-noplan", policy_number: "P-NOPLAN" });
    const withPlan = basePolicy({ id: "p-plan", policy_number: "P-PLAN" });
    policies = [noPlan, withPlan];
    policyStats = [baseStats(withPlan)];
    const wrapper = mount(PoliciesView);
    await flushPromises();
    const th = wrapper.findAll("th").find((el) => el.text().includes("下期扣款日"))!;
    await th.trigger("click");
    await flushPromises();
    await th.trigger("click");
    await flushPromises();
    const rows = wrapper.findAll("tbody tr");
    expect(rows[0]!.text()).toContain("P-PLAN");
    expect(rows[rows.length - 1]!.text()).toContain("P-NOPLAN");
  });
});
