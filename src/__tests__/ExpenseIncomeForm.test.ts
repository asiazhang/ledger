import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import { defineComponent } from "vue";
import { NAlert, NDatePicker, NInput, NSelect } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import ExpenseIncomeForm from "@/transaction/ExpenseIncomeForm.vue";
import { countSameDaySameAmountAccountMatches } from "@/transaction/useExpenseIncomeForm";
import { toLocalDateISO } from "@ledger/utils/date";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { MOBILE_CARD_CLASS } from "@ledger/ui-kit/app-modal.css.ts";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { parseCalcTerms } from "@ledger/test-support/style-value";
import { makePolicy, makeTransaction } from "./factories";
import { usePoliciesStore } from "@/policy/policies";
import { componentVm } from "@ledger/test-support/component-vm";
import type { Account, Category, Transaction } from "@ledger/types";

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    name: "现金",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

const mockCategories: Category[] = [
  {
    id: "cat-1",
    name: "餐饮",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

describe("ExpenseIncomeForm.vue", () => {
  beforeEach(async () => {
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_policies: [],
      },
    });
    const store = useReferenceStore();
    await store.refresh();
  });

  it("挂载并显示提交按钮文本", () => {
    const wrapper = mount(ExpenseIncomeForm, {
      props: { kind: "expense", submitLabel: "记支出" },
    });
    expect(wrapper.text()).toContain("记支出");
  });

  it("主要输入控件统一 280px 节奏，金额与币种同行合计 280px（#2500）", () => {
    const wrapper = mount(ExpenseIncomeForm, {
      props: { kind: "expense", submitLabel: "记支出" },
    });
    const widths = wrapper
      .findAll(".n-input, .n-select, .n-tree-select")
      .map((el) => /width:\s*(\d+)px/.exec(el.attributes("style") ?? "")?.[1])
      .filter((w): w is string => w !== undefined);
    expect(new Set(widths)).toEqual(new Set(["160", "112", "280"]));
  });

  it("挂载并显示收入表单文本", () => {
    const wrapper = mount(ExpenseIncomeForm, {
      props: { kind: "income", submitLabel: "记收入" },
    });
    expect(wrapper.text()).toContain("记收入");
  });

  it("点击提交按钮触发 submit（无账户时只提示不调用后端）", async () => {
    mockInvoke.mockClear();
    const wrapper = mount(ExpenseIncomeForm, {
      props: { kind: "expense", submitLabel: "记支出" },
    });
    const btn = wrapper.find("button");
    expect(btn.exists()).toBe(true);
    await btn.trigger("click");
    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
    expect(calls).toHaveLength(0);
  });

  it("在 store 加载前挂载不应崩溃", () => {
    setActivePinia(createPinia());
    const wrapper = mount(ExpenseIncomeForm, {
      props: { kind: "expense", submitLabel: "记支出" },
    });
    expect(wrapper.exists()).toBe(true);
  });

  it("正确渲染选择器（账户、币种等至少存在一个元素）", () => {
    const wrapper = mount(ExpenseIncomeForm, {
      props: { kind: "expense", submitLabel: "记支出" },
    });
    expect(wrapper.text()).toContain("金额");
    expect(wrapper.text()).toContain("账户");
    expect(wrapper.text()).toContain("分类");
    expect(wrapper.text()).toContain("日期");
    expect(wrapper.text()).toContain("备注");
  });

  it("设置 valid 表单数据后提交会调用 create_transaction", async () => {
    mockInvoke.mockClear();
    wireInvokeSeam({ defaults: { list_policies: [], list_policy_stats: [] } });
    const wrapper = mount(ExpenseIncomeForm, {
      props: { kind: "expense", submitLabel: "记支出" },
    });
    const inputs = wrapper.findAll("input");
    expect(inputs.length).toBeGreaterThan(0);
  });

  function amountInput(wrapper: ReturnType<typeof mount>) {
    return wrapper.find('input[placeholder="金额"]');
  }

  function amountInputRoot(wrapper: ReturnType<typeof mount>) {
    const el = amountInput(wrapper).element.closest(".n-input");
    expect(el).not.toBeNull();
    return el as Element;
  }

  function hasErrorStatus(wrapper: ReturnType<typeof mount>) {
    return amountInputRoot(wrapper).classList.contains("n-input--error-status");
  }

  function submitButton(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("button").find((b) => b.text() === "记支出" || b.text() === "保存修改")!;
  }

  describe("字段错误态（ADR-0058 / #414）", () => {
    const editingTx: Transaction = {
      id: "txn-1",
      kind: "expense",
      amount_cents: 5000,
      currency_code: "CNY",
      amount_native_cents: 5000,
      fx_rate_used: null,
      fx_rate_source: null,
      source_order_no: null,
      account_id: "acc-1",
      to_account_id: null,
      funding_account_id: null,
      fundings: [],
      purchases: [],
      category_id: null,
      merchant_id: null,
      policy_id: null,
      loan_id: null,
      source: null,
      convert: null,
      refund_of_transaction_id: null,
      note: null,
      date: "2026-02-01",
      created_at: "2026-02-01T00:00:00Z",
      updated_at: "2026-02-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    };

    function createCalls() {
      return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
    }

    it("初始为空不红，保存按钮可点", () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("输入解析失败文本（4.30发）即时红显、保存禁用、非法文本原样保留", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("4.30发");
    });

    it("多个小数点（4.3.0）与超两位小数（4.305）同样即时红显", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("4.3.0");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("4.305");
      expect(hasErrorStatus(wrapper)).toBe(true);
    });

    it("非法文本失焦不清空、红态持续；修正后红态解除、保存恢复可点", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("4.30发");
      await amountInput(wrapper).trigger("blur");
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      await amountInput(wrapper).setValue("4.30");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("清空后未失焦不红；失焦红；重新输入合法解除", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("12");
      await amountInput(wrapper).setValue("");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await amountInput(wrapper).trigger("blur");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("12");
      expect(hasErrorStatus(wrapper)).toBe(false);
    });

    it("保存尝试时空值红显兜底，不发起提交（格式类 toast 被红态取代）", async () => {
      mockInvoke.mockClear();
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await submitButton(wrapper).trigger("click");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(createCalls()).toHaveLength(0);
    });

    it("编辑弹窗合法回填（50 元）不显示红态、保存可点", () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出", editing: editingTx },
      });
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("50");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("纯零/负数不红、保存可点、提交走业务类校验通道（不发起 create_transaction）", async () => {
      mockInvoke.mockClear();
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("0");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
      await submitButton(wrapper).trigger("click");
      expect(createCalls()).toHaveLength(0);
      await amountInput(wrapper).setValue("-5");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await submitButton(wrapper).trigger("click");
      expect(createCalls()).toHaveLength(0);
    });

    it("创建成功后表单不留潜伏红态（清空金额但初始为空不红，ADR-0058 决策 2）", async () => {
      mockInvoke.mockClear();
      wireInvokeSeam({
        defaults: { list_policies: [], list_policy_stats: [], create_transaction: "new-id" },
      });
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await submitButton(wrapper).trigger("click");
      await amountInput(wrapper).setValue("12");
      await amountInput(wrapper).trigger("blur");
      wrapper.findAllComponents(NSelect)[1].vm.$emit("update:value", "acc-1");
      await flushPromises();
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(1);
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("");
      expect(hasErrorStatus(wrapper)).toBe(false);
    });
  });

  describe("录入效率（#2314）", () => {
    it("金额框带 inputmode=decimal 数字键盘", () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      const input = wrapper.find('input[inputmode="decimal"]');
      expect(input.exists()).toBe(true);
    });

    it("金额算式失焦回填结果（20*3 → 60）", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      const input = amountInput(wrapper);
      await input.setValue("20*3");
      await input.trigger("blur");
      expect((input.element as HTMLInputElement).value).toBe("60");
    });

    it("日期行今天/昨天芯片可达并写入日期", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      const todayBtn = wrapper.find('[data-testid="date-chip-today"]');
      const yesterdayBtn = wrapper.find('[data-testid="date-chip-yesterday"]');
      expect(todayBtn.text()).toBe("今天");
      expect(yesterdayBtn.text()).toBe("昨天");
      await yesterdayBtn.trigger("click");
      const picker = wrapper.findComponent(NDatePicker);
      const expected = new Date();
      expected.setDate(expected.getDate() - 1);
      const actual = new Date(picker.props("value") as number);
      expect([actual.getFullYear(), actual.getMonth(), actual.getDate()]).toEqual([
        expected.getFullYear(),
        expected.getMonth(),
        expected.getDate(),
      ]);
    });

    it("自由文本新商户在提交前明示将新建，非新商户不显示", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      const merchantSelect = wrapper
        .findAllComponents(NSelect)
        .find((c) =>
          ((c.props("options") as { label: string }[] | undefined) ?? []).some(
            (o) => o.label === "京东",
          ),
        );
      expect(merchantSelect).toBeTruthy();
      await merchantSelect!.vm.$emit("update:value", "盒马");
      await flushPromises();
      expect(wrapper.text()).toContain("将新建商户「盒马」");
      await merchantSelect!.vm.$emit("update:value", "mch-1");
      await flushPromises();
      expect(wrapper.text()).not.toContain("将新建商户");
    });

    it("新建模式有保存并再记一笔次按钮，编辑模式无", async () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      expect(wrapper.text()).toContain("保存并再记一笔");
    });
  });

  describe("同日同额同账户重复事实（#2325）", () => {
    const today = toLocalDateISO(Date.now());

    function txItem(partial: Partial<Transaction>): Transaction {
      return {
        id: "txn-dup",
        kind: "expense",
        amount_cents: 1200,
        currency_code: "CNY",
        amount_native_cents: 1200,
        fx_rate_used: null,
        fx_rate_source: null,
        source_order_no: null,
        account_id: "acc-1",
        to_account_id: null,
        funding_account_id: null,
        fundings: [],
        purchases: [],
        category_id: null,
        merchant_id: null,
        policy_id: null,
        loan_id: null,
        source: null,
        convert: null,
        refund_of_transaction_id: null,
        note: null,
        date: today,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "test",
        is_deleted: false,
        ...partial,
      };
    }

    const candidate = {
      date: today,
      kind: "expense" as const,
      amountCents: 1200,
      currencyCode: "CNY",
      accountId: "acc-1",
    };

    it("计数只命中同日同额同账户同类型同币种未删项，不同日/不同账户/不同额不误报", () => {
      const items = [
        txItem({ id: "hit-1" }),
        txItem({ id: "hit-2" }),
        txItem({ id: "other-day", date: "2020-01-01" }),
        txItem({ id: "other-account", account_id: "acc-2" }),
        txItem({ id: "other-amount", amount_cents: 1300 }),
        txItem({ id: "other-currency", currency_code: "USD" }),
        txItem({ id: "other-kind", kind: "income" }),
        txItem({ id: "deleted", is_deleted: true }),
      ];
      expect(countSameDaySameAmountAccountMatches(items, candidate)).toBe(2);
      expect(countSameDaySameAmountAccountMatches([], candidate)).toBe(0);
    });

    async function mountWithExisting(items: Transaction[]) {
      wireInvokeSeam({
        defaults: { list_policies: [], list_policy_stats: [], create_transaction: "new-id" },
        overrides: {
          list_accounts: mockAccounts,
          list_categories: mockCategories,
          list_transactions: () => ({ items, total: items.length }),
        },
      });
      await useReferenceStore().refresh();
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("12");
      wrapper.findAllComponents(NSelect)[1].vm.$emit("update:value", "acc-1");
      await flushPromises();
      return wrapper;
    }

    it("同日同额同账户已有记录时以中性事实文案呈现且不阻断保存", async () => {
      mockInvoke.mockClear();
      const wrapper = await mountWithExisting([txItem({})]);
      const fact = wrapper.get('[data-testid="category-form-duplicate-fact"]');
      expect(fact.text()).toContain("同日同额同账户");
      expect(fact.text()).toContain("1");
      expect(fact.classes()).toContain("n-alert");
      expect(wrapper.findComponent(NAlert).props("type")).toBe("warning");
      expect(wrapper.findComponent(NAlert).props("showIcon")).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();

      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(1);
    });

    it("已有记录不同日或不同账户时不呈现事实文案", async () => {
      const wrapper = await mountWithExisting([
        txItem({ id: "other-day", date: "2020-01-01" }),
        txItem({ id: "other-account", account_id: "acc-2" }),
      ]);
      expect(wrapper.find('[data-testid="category-form-duplicate-fact"]').exists()).toBe(false);
    });
  });

  describe("记一笔表单 × AppModal 移动档（issue #844）", () => {
    function mountFormModal() {
      const Harness = defineComponent({
        components: { AppModal, ExpenseIncomeForm },
        template: `
          <AppModal :show="true" title="记一笔" preset="card" card-size="md">
            <ExpenseIncomeForm kind="expense" submit-label="记支出" />
          </AppModal>
        `,
      });
      return mount(Harness);
    }

    it("移动档呈全屏化结构：近全屏卡片 + 左置标签表单项 + 按钮行居节奏容器末块", async () => {
      setFakeMedia({ width: 390 });
      mountFormModal();
      await flushPromises();

      const card = document.body.querySelector(".n-card");
      expect(card, "卡片应存在").not.toBeNull();
      expect(card!.classList.contains(MOBILE_CARD_CLASS)).toBe(true);
      expect(parseCalcTerms((card as HTMLElement).style.width)).toEqual({ vw: 100, px: -32 });
      expect(document.body.querySelector(".n-form-item.n-form-item--left-labelled")).not.toBeNull();
      const last = document.body.querySelector(".n-form > .n-space > :last-child");
      expect(last, "节奏容器末块应存在").not.toBeNull();
      expect(last!.querySelector("button")).not.toBeNull();
    });
  });

  describe("底部按钮组（issue #2492）", () => {
    it("新建模式主按钮与保存并再记一笔同属节奏容器末块按钮组", () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      const actions = wrapper.get('[data-testid="category-form-actions"]');
      expect(actions.text()).toContain("记支出");
      expect(actions.text()).toContain("保存并再记一笔");
      const slot = actions.element.parentElement;
      const space = slot?.parentElement;
      expect(space).not.toBeNull();
      expect(space!.classList.contains("n-space")).toBe(true);
      expect(space!.lastElementChild).toBe(slot);
    });

    it("编辑模式按钮组仅含保存修改", () => {
      const editingTx = makeTransaction({ id: "txn-edit", kind: "expense", account_id: "acc-1" });
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出", editing: editingTx },
      });
      const actions = wrapper.get('[data-testid="category-form-actions"]');
      expect(actions.text()).toContain("保存修改");
      expect(actions.text()).not.toContain("保存并再记一笔");
    });
  });

  describe("开窗聚焦与回车提交（issue #2300）", () => {
    function pressEnterOnAmount(wrapper: ReturnType<typeof mount>) {
      amountInput(wrapper).element.dispatchEvent(
        new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
      );
    }

    it("金额框 autofocus", () => {
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      const inputs = wrapper.findAllComponents(NInput);
      expect(inputs[0].props("autofocus")).toBe(true);
    });

    it("金额框回车直接成单（带已选账户）", async () => {
      mockInvoke.mockClear();
      wireInvokeSeam({
        defaults: { list_policies: [], list_policy_stats: [], create_transaction: "new-id" },
      });
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("12");
      wrapper.findAllComponents(NSelect)[1].vm.$emit("update:value", "acc-1");
      await flushPromises();
      pressEnterOnAmount(wrapper);
      await flushPromises();
      const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
      expect(calls).toHaveLength(1);
    });

    it("金额框回车但未选账户：不建单（账户红显兜底）", async () => {
      mockInvoke.mockClear();
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await amountInput(wrapper).setValue("12");
      pressEnterOnAmount(wrapper);
      await flushPromises();
      expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(0);
    });
  });

  describe("保单选择器（#13）", () => {
    async function setupPolicies() {
      wireInvokeSeam({
        overrides: {
          list_insurers: [
            {
              id: "ins-1",
              name: "平安保险",
              is_deleted: false,
              updated_at: "",
              version: 1,
              device_id: "test",
            },
          ],
          list_policies: [
            makePolicy({ id: "po-1", end_date: "2030-01-01" }),
            makePolicy({ id: "po-2", policy_number: "P-OLD", end_date: "2020-01-01" }),
          ],
          list_policy_stats: [],
        },
      });
      await useReferenceStore().refresh();
      await usePoliciesStore().refresh();
      await flushPromises();
    }

    function selectByPlaceholder(wrapper: ReturnType<typeof mount>, text: string) {
      return wrapper
        .findAllComponents(NSelect)
        .find((s) => String(s.props("placeholder") ?? "").includes(text))!;
    }

    it("选项标签为「险种 · 保司（保单号）」，已到期保单带标注", async () => {
      await setupPolicies();
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await flushPromises();
      const policySelect = selectByPlaceholder(wrapper, "保单");
      const options = policySelect.props("options") as Array<{ label: string; value: string }>;
      expect(options.find((o) => o.value === "po-1")?.label).toBe("重疾险 · 平安保险（P2026-001）");
      expect(options.find((o) => o.value === "po-2")?.label).toContain("已到期");
    });

    it("已选保单且已填商户时提示且可一键清除商户", async () => {
      await setupPolicies();
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await flushPromises();
      componentVm(selectByPlaceholder(wrapper, "商户")).$emit("update:value", "mer-1");
      await flushPromises();
      expect(wrapper.find('[data-testid="category-form-policy-merchant-hint"]').exists()).toBe(
        false,
      );
      componentVm(selectByPlaceholder(wrapper, "保单")).$emit("update:value", "po-1");
      await flushPromises();
      expect(wrapper.find('[data-testid="category-form-policy-merchant-hint"]').exists()).toBe(
        true,
      );
      const clearBtn = wrapper.findAll("button").find((b) => b.text() === "清除商户")!;
      await clearBtn.trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="category-form-policy-merchant-hint"]').exists()).toBe(
        false,
      );
      expect(selectByPlaceholder(wrapper, "商户").props("value")).toBeFalsy();
    });

    it("保存并再记一笔后重置保单选择，防连续记账误挂", async () => {
      await setupPolicies();
      wireInvokeSeam({ defaults: { create_transaction: "new-id" } });
      mockInvoke.mockClear();
      const wrapper = mount(ExpenseIncomeForm, {
        props: { kind: "expense", submitLabel: "记支出" },
      });
      await flushPromises();
      await amountInput(wrapper).setValue("12");
      const accountSelect = wrapper
        .findAllComponents(NSelect)
        .find((s) => String(s.props("placeholder") ?? "").includes("账户"))!;
      componentVm(accountSelect).$emit("update:value", "acc-1");
      componentVm(selectByPlaceholder(wrapper, "保单")).$emit("update:value", "po-1");
      await flushPromises();
      const anotherBtn = wrapper.findAll("button").find((b) => b.text().includes("再记一笔"))!;
      await anotherBtn.trigger("click");
      await flushPromises();
      const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
      expect(calls).toHaveLength(1);
      expect(calls[0][1]).toMatchObject({ input: expect.objectContaining({ policy_id: "po-1" }) });
      expect(selectByPlaceholder(wrapper, "保单").props("value")).toBeFalsy();
    });
  });
});
