import { describe, it, expect, vi, beforeEach } from "vitest";
import { lastInvokeArgs, mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { deferred } from "@ledger/test-support/deferred";
import { fireProp } from "@ledger/test-support/component-vm";
import { messageCalls } from "@ledger/test-support/message-mock";
import { mount, flushPromises } from "@vue/test-utils";
import {
  NButton,
  NCard,
  NDataTable,
  NDialogProvider,
  NDropdown,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NSelect,
} from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { h, nextTick } from "vue";
import { registerToastSink } from "@ledger/loadable";
import { useSavingsGoalsStore } from "@/savings-goal/savingsGoals";
import { useAppStore } from "@/stores/app";
import AccountsView from "@/views/AccountsView.vue";
import TransactionForm from "@/transaction/TransactionForm.vue";
import ExpenseIncomeForm from "@/transaction/ExpenseIncomeForm.vue";
import TransferForm from "@/transaction/TransferForm.vue";
import AccountLink from "@/accounts/AccountLink.vue";
import {
  makeFakeSink,
  makeGoalPair,
  makeSavingsGoal,
  makeSavingsGoalProgress,
  makeSubscriptionPlan,
  makeTransferPlan,
  resetToastSink,
} from "./factories";
import { amountPrivacyEnabled, formatAmount } from "@ledger/money";
import type {
  Account,
  AccountBalance,
  SavingsGoalProgress,
  ScheduledTransactionWithExt,
} from "@ledger/types";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

function makeAccount(id: string, name: string): Account {
  return {
    id,
    name,
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
  };
}

const mockBalances: AccountBalance[] = [
  { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
  { account: makeAccount("acc-2", "银行"), balance_cents: -500 },
];

let goalProgress: SavingsGoalProgress[] = [];

beforeEach(async () => {
  pushMock.mockReset();
  goalProgress = [];
  await wireInvokeSeam({
    defaults: { list_account_balances: mockBalances },
    overrides: {
      list_accounts: mockBalances.map((b) => b.account),
      savings_goal_progress: () => Promise.resolve(goalProgress),
    },
    refreshReferenceStores: true,
  }).ready;
  await useSavingsGoalsStore()
    .refresh()
    .catch(() => {});
});

describe("AccountsView 账户名下钻（issue #97）", () => {
  it("账户名称渲染为可点击组件（标题提示查看该账户的交易）", async () => {
    const wrapper = mountView();
    await flushPromises();
    const links = wrapper.findAllComponents(AccountLink);
    expect(links.length).toBe(2);
    expect(links[0].text()).toBe("现金");
    expect(links[0].attributes("title")).toBe("查看该账户的交易");
  });

  it("点击账户名称跳转交易页并携带该账户过滤参数", async () => {
    const wrapper = mountView();
    await flushPromises();
    const links = wrapper.findAllComponents(AccountLink);
    await links[1].find("button").trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: { account: "acc-2" },
    });
  });

  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }
});

describe("AccountsView 行菜单冒烟（issue #551：右键 + 「⋯」双入口）", () => {
  function bodyRows(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-data-table-tbody .n-data-table-tr");
  }

  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
  }

  function menuKeys(wrapper: ReturnType<typeof mount>) {
    return (rowMenu(wrapper).props("options") as Array<{ key: string }>).map((o) => o.key);
  }

  async function openMenuOnRow(wrapper: ReturnType<typeof mount>, index = 0) {
    await bodyRows(wrapper)[index].trigger("contextmenu");
    await flushPromises();
  }

  async function openMenuOnMoreButton(wrapper: ReturnType<typeof mount>, index = 0) {
    await wrapper.findAll('button[aria-label="更多操作"]')[index].trigger("click");
    await flushPromises();
  }

  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  it("行右键弹出行菜单：编辑 / 调整余额 / 删除", async () => {
    const wrapper = mountView();
    await flushPromises();
    expect(rowMenu(wrapper).props("show")).toBe(false);
    await openMenuOnRow(wrapper, 0);
    expect(rowMenu(wrapper).props("show")).toBe(true);
    expect(menuKeys(wrapper)).toEqual([
      "record",
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
  });

  it("操作列「⋯」按钮弹出行菜单（第二入口，与右键共用同一菜单）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnMoreButton(wrapper, 1);
    expect(rowMenu(wrapper).props("show")).toBe(true);
    expect(menuKeys(wrapper)).toEqual([
      "record",
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
  });

  it("菜单选中「编辑」分派到编辑弹窗并回填目标行（第二行「银行」）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 1);
    fireProp(rowMenu(wrapper), "onSelect", "edit");
    await flushPromises();
    const editModal = wrapper
      .findAllComponents(NModal)
      .find((m) => m.props("title") === "编辑账户")!;
    expect(editModal.props("show")).toBe(true);
    const editForm = wrapper.findAllComponents(NForm)[1];
    expect(editForm.findComponent(NInput).props("value")).toBe("银行");
  });

  it("菜单「查看流水」项分派到交易页该账户（#2554，删除分发接线即红）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 1);
    const options = rowMenu(wrapper).props("options") as Array<{ label: string; key?: string }>;
    const view = options.find((o) => o.key === "view")!;
    expect(view.label).toBe("查看流水");
    fireProp(rowMenu(wrapper), "onSelect", "view");
    await flushPromises();
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: { account: "acc-2" },
    });
  });

  it("投资账户行菜单首项为「查看投资明细」并直达投资明细（#2554/#2544）", async () => {
    const invBalances: AccountBalance[] = [
      {
        account: { ...makeAccount("acc-inv", "证券账户"), type: "investment" },
        balance_cents: 5000,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: invBalances },
      overrides: { list_accounts: invBalances.map((b) => b.account) },
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 0);
    const options = rowMenu(wrapper).props("options") as Array<{ label: string; key?: string }>;
    expect(options[0].label).toBe("查看投资明细");
    fireProp(rowMenu(wrapper), "onSelect", "view");
    await flushPromises();
    expect(pushMock).toHaveBeenCalledWith({
      name: "investments",
      query: { tab: "detail", account: "acc-inv" },
    });
  });
});

describe("AccountsView 移动档（issue #847 / ADR-0088 决策 11 票⑦，词汇表「窗口分级」）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function bodyRows(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-data-table-tbody .n-data-table-tr");
  }

  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
  }

  function menuKeys(wrapper: ReturnType<typeof mount>) {
    return (rowMenu(wrapper).props("options") as Array<{ key: string }>).map((o) => o.key);
  }

  function moreButtons(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll('button[aria-label="更多操作"]');
  }

  const mobileBalances: AccountBalance[] = [
    { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
    { account: { ...makeAccount("acc-2", "银行"), type: "bank" }, balance_cents: -500 },
  ];

  async function wireMobileBalances() {
    await wireInvokeSeam({
      defaults: { list_account_balances: mobileBalances },
      overrides: { list_accounts: mobileBalances.map((b) => b.account) },
    }).ready;
  }

  it("桌面档零变化：五列全列、行内新增表单、「⋯」无 48px 扩径", async () => {
    const wrapper = mountView();
    await flushPromises();
    const table = wrapper.findComponent(NDataTable);
    expect((table.props("columns") as unknown[]).length).toBe(5);
    const createForm = wrapper.findAllComponents(NForm)[0];
    expect(createForm.props("inline")).toBe(true);
    const btn = moreButtons(wrapper)[0].element as HTMLElement;
    expect(btn.style.width).toBe("");
  });

  it("移动档列结构三分：名称（类型/币种并入副行）、余额、操作——无横向滚动前提", async () => {
    setFakeMedia({ width: 600 });
    await wireMobileBalances();
    const wrapper = mountView();
    await flushPromises();
    const table = wrapper.findComponent(NDataTable);
    const columns = table.props("columns") as Array<{ key?: string }>;
    expect(columns.map((c) => c.key)).toEqual(["account.name", "balance_cents", "actions"]);
    expect(bodyRows(wrapper)[1].text()).toContain("银行卡 · CNY");
  });

  it("移动档：新增账户表单纵向堆叠（标签上置 + 控件满宽）", async () => {
    setFakeMedia({ width: 600 });
    const wrapper = mountView();
    await flushPromises();
    await wrapper.get('[data-testid="account-create-open"]').trigger("click");
    await flushPromises();
    const createForm = wrapper.findAllComponents(NForm)[0];
    expect(createForm.props("inline")).toBe(false);
    expect(createForm.props("labelPlacement")).toBe("top");
  });

  it("移动档：新增账户靠 + 按钮打开 AppModal（issue #2389），桌面档无此按钮", async () => {
    setFakeMedia({ width: 600 });
    const mobile = mountView();
    await flushPromises();
    const openBtn = mobile.get('[data-testid="account-create-open"]');
    expect(openBtn.text()).toContain("新增账户");
    expect(mobile.findAllComponents(NModal).some((m) => m.props("show"))).toBe(false);
    await openBtn.trigger("click");
    await flushPromises();
    expect(mobile.findAllComponents(NModal).some((m) => m.props("show"))).toBe(true);
    mobile.unmount();

    setFakeMedia({ width: 1280 });
    const desktop = mountView();
    await flushPromises();
    expect(desktop.find('[data-testid="account-create-open"]').exists()).toBe(false);
    desktop.unmount();
  });

  it("移动档：「⋯」按钮 48px 触控目标（ADR-0088 全局验收基线，桌面不挂）", async () => {
    setFakeMedia({ width: 600 });
    const wrapper = mountView();
    await flushPromises();
    for (const btn of moreButtons(wrapper)) {
      const el = btn.element as HTMLElement;
      expect(el.style.width).toBe("48px");
      expect(el.style.height).toBe("48px");
    }
  });

  it("移动档：账户名换行不截断（触屏无悬停全文，悬停替代「空间够则常驻」）；桌面保持 nowrap", async () => {
    setFakeMedia({ width: 600 });
    const mobile = mountView();
    await flushPromises();
    const mobileLink = mobile.findAllComponents(AccountLink)[0].element as HTMLElement;
    expect(mobileLink.style.whiteSpace).toBe("normal");
    mobile.unmount();

    setFakeMedia({ width: 1280 });
    const desktop = mountView();
    await flushPromises();
    const desktopLink = desktop.findAllComponents(AccountLink)[0].element as HTMLElement;
    expect(desktopLink.style.whiteSpace).toBe("");
  });

  it("跨断点缩窗实时换列（五列 ⇄ 三列）", async () => {
    const wrapper = mountView();
    await flushPromises();
    const table = wrapper.findComponent(NDataTable);
    expect((table.props("columns") as unknown[]).length).toBe(5);
    setFakeMedia({ width: 600 });
    await flushPromises();
    expect((table.props("columns") as unknown[]).length).toBe(3);
    setFakeMedia({ width: 1280 });
    await flushPromises();
    expect((table.props("columns") as unknown[]).length).toBe(5);
  });

  it("触控轴：「⋯」与右键两轴一致——同一菜单、同一选项闭集", async () => {
    setFakeMedia({ width: 600, hover: "none", pointer: "coarse" });
    const wrapper = mountView();
    await flushPromises();
    const expected = [
      "record",
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ];

    await bodyRows(wrapper)[0].trigger("contextmenu");
    await flushPromises();
    expect(rowMenu(wrapper).props("show")).toBe(true);
    expect(menuKeys(wrapper)).toEqual(expected);
    fireProp(rowMenu(wrapper), "onClickoutside");
    await flushPromises();
    expect(rowMenu(wrapper).props("show")).toBe(false);
    await moreButtons(wrapper)[1].trigger("click");
    await flushPromises();
    expect(rowMenu(wrapper).props("show")).toBe(true);
    expect(menuKeys(wrapper)).toEqual(expected);
  });

  it("移动档：金额隐私模式生效（余额掩码，名称/类型/币种副行不掩）", async () => {
    setFakeMedia({ width: 600 });
    await wireMobileBalances();
    const wrapper = mountView();
    await flushPromises();
    const visible = formatAmount(1000, {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    });
    expect(wrapper.text()).toContain(visible);
    amountPrivacyEnabled.value = true;
    await nextTick();
    expect(wrapper.text()).toContain("••••");
    expect(wrapper.text()).not.toContain(visible);
    expect(bodyRows(wrapper)[1].text()).toContain("银行卡 · CNY");
    amountPrivacyEnabled.value = false;
    await nextTick();
    expect(wrapper.text()).toContain(visible);
  });

  const CNY = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };

  function dialogContent(): HTMLElement {
    return [...document.body.querySelectorAll<HTMLElement>(".n-dialog__content")].at(-1)!;
  }

  function dialogButton(text: string): HTMLElement | undefined {
    const buttons = [...document.body.querySelectorAll<HTMLElement>(".n-dialog__action button")];
    return buttons.filter((b) => b.textContent?.trim() === text).at(-1);
  }

  it("移动档：归档确认框可读可用——余额句在正文容器内、无固定宽度（不横向溢出）", async () => {
    setFakeMedia({ width: 600 });
    const wrapper = mountView();
    await flushPromises();
    await moreButtons(wrapper)[0].trigger("click");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "archive");
    await flushPromises();

    const content = dialogContent();
    expect(content.textContent).toContain("现金");
    expect(content.textContent).toContain(formatAmount(1000, CNY));
    expect(content.textContent).toContain("仍计入净资产与余额合计");

    const lines = content.firstElementChild as HTMLElement;
    expect(lines.style.display).toBe("flex");
    expect(lines.style.flexDirection).toBe("column");
    expect(lines.style.width).toBe("");
    expect(lines.style.minWidth).toBe("");
    expect(content.children).toHaveLength(1);
    const lineTexts = [...lines.children].map((el) => el.textContent ?? "");
    expect(lineTexts.some((t) => t.includes("仍计入净资产与余额合计"))).toBe(true);

    expect(dialogButton("归档")).toBeTruthy();
  });

  it("移动档：已归档分区展开后行可读（名称链接 + 余额），该行菜单含「恢复」与「删除」", async () => {
    setFakeMedia({ width: 600 });
    const archivedRows: AccountBalance[] = [
      { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
      {
        account: { ...makeAccount("acc-2", "银行"), type: "bank", is_archived: true },
        balance_cents: -500,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: archivedRows },
      overrides: { list_accounts: archivedRows.map((b) => b.account) },
    }).ready;
    const wrapper = mountView();
    await flushPromises();

    await wrapper.find('[data-testid="accounts-archived-toggle"]').trigger("click");
    await flushPromises();
    const archivedCard = wrapper.find('[data-testid="accounts-archived-card"]');
    const archivedTableRows = archivedCard.findAll("tbody tr");
    expect(archivedTableRows).toHaveLength(1);
    expect(archivedTableRows[0].text()).toContain("银行卡 · CNY");
    expect(archivedTableRows[0].text()).toContain(formatAmount(-500, CNY));

    const archivedLink = archivedCard.findAllComponents(AccountLink)[0];
    expect(archivedLink.text()).toBe("银行");
    expect(archivedLink.attributes("title")).toBe("查看该账户的交易");

    await moreButtons(wrapper)[1].trigger("click");
    await flushPromises();
    const menu = wrapper
      .findAllComponents(NDropdown)
      .find((d) =>
        (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "restore"),
      )!;
    expect((menu.props("options") as Array<{ key: string }>).map((o) => o.key)).toEqual([
      "view",
      "restore",
      "menu-divider",
      "delete",
    ]);
  });

  it("已归档汇总文案以实色呈现（无 opacity 弱化）", async () => {
    const archivedRows: AccountBalance[] = [
      {
        account: { ...makeAccount("acc-2", "银行"), type: "bank", is_archived: true },
        balance_cents: -500,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: archivedRows },
      overrides: { list_accounts: archivedRows.map((b) => b.account) },
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    const summary = wrapper.find('[data-testid="accounts-archived-summary"]');
    expect(summary.exists()).toBe(true);
    const style = summary.attributes("style") ?? "";
    expect(style).not.toContain("opacity");
    expect(style).toMatch(/color:\s*rgb\(/);
  });
});

describe("AccountsView 信用卡档案（spec #1327 / ADR-0119）", () => {
  const cardBalances: AccountBalance[] = [
    {
      account: {
        ...makeAccount("acc-credit", "招行信用卡"),
        type: "credit",
        credit_limit_cents: 5_000_000,
        statement_day: 5,
        due_day: 25,
      },
      balance_cents: -320_000,
    },
    {
      account: {
        ...makeAccount("acc-hot", "中信信用卡"),
        type: "credit",
        credit_limit_cents: 1_000_000,
        statement_day: 20,
        due_day: 8,
      },
      balance_cents: -950_000,
    },
    { account: makeAccount("acc-cash", "现金"), balance_cents: 1000 },
    {
      account: { ...makeAccount("acc-nolimit", "无额度卡"), type: "credit" },
      balance_cents: -500,
    },
    {
      account: {
        ...makeAccount("acc-clear", "已还清卡"),
        type: "credit",
        credit_limit_cents: 1_000_000,
      },
      balance_cents: 0,
    },
  ];

  const CNY = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };

  async function wireCards() {
    await wireInvokeSeam({
      defaults: { list_account_balances: cardBalances, update_account: null },
      overrides: { list_accounts: cardBalances.map((b) => b.account) },
      refreshReferenceStores: true,
    }).ready;
  }

  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function bodyRows(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-data-table-tbody .n-data-table-tr");
  }

  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
  }

  async function openEditOnRow(wrapper: ReturnType<typeof mount>, index: number) {
    await wrapper.findAll('button[aria-label="更多操作"]')[index].trigger("click");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "edit");
    await flushPromises();
  }

  function editForm(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NForm)[1];
  }

  function editModal(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NModal).find((m) => m.props("title") === "编辑账户")!;
  }

  it("列表：信用卡行在既有余额单元格内多一行使用率；无欠款/未设额度/非信用卡行都不显示", async () => {
    await wireCards();
    const wrapper = mountView();
    await flushPromises();
    const rows = bodyRows(wrapper);
    expect(rows[0].text()).toContain("已用 6%");
    expect(rows[1].text()).toContain("已用 95%");
    expect(rows[2].text(), "现金账户不是信用卡").not.toContain("已用");
    expect(rows[3].text(), "未设额度算不出使用率").not.toContain("已用");
    expect(rows[4].text(), "已还清（0%）不显示").not.toContain("已用");
  });

  it("列表：使用率 ≥90% 才用警示色（其余用实色弱化色，两者不同）", async () => {
    await wireCards();
    const wrapper = mountView();
    await flushPromises();
    const line = (wrapper: ReturnType<typeof mount>, index: number, text: string) =>
      bodyRows(wrapper)
        [index].findAll("div")
        .find((d) => d.text() === text)!;
    const warningStyle = line(wrapper, 1, "已用 95%").attributes("style") ?? "";
    const ordinaryStyle = line(wrapper, 0, "已用 6%").attributes("style") ?? "";
    expect(warningStyle).toContain("color");
    expect(ordinaryStyle).toContain("color");
    expect(warningStyle).not.toBe(ordinaryStyle);
    expect(warningStyle).not.toContain("opacity");
    expect(ordinaryStyle).not.toContain("opacity");
  });

  it("移动档：信用卡小字仍在余额单元格内，列结构不变（三列）", async () => {
    setFakeMedia({ width: 600 });
    await wireCards();
    const wrapper = mountView();
    await flushPromises();
    const table = wrapper.findComponent(NDataTable);
    expect((table.props("columns") as unknown[]).length).toBe(3);
    expect(bodyRows(wrapper)[0].text()).toContain("已用 6%");
  });

  it("新增表单：选「信用卡」才出现额度/账单日/还款日三个输入", async () => {
    await wireCards();
    const wrapper = mountView();
    await flushPromises();
    const createForm = () => wrapper.findAllComponents(NForm)[0];
    expect(createForm().text()).not.toContain("信用额度");

    wrapper.findAllComponents(NSelect)[0].vm.$emit("update:value", "credit");
    await flushPromises();
    expect(createForm().text()).toContain("信用额度");
    expect(createForm().text()).toContain("账单日");
    expect(createForm().text()).toContain("还款日");

    wrapper.findAllComponents(NSelect)[0].vm.$emit("update:value", "bank");
    await flushPromises();
    expect(createForm().text()).not.toContain("信用额度");
  });

  it("编辑弹窗：信用卡账户回填档案输入并显示只读额度用量与下次账单节点（ISO 具体日期）", async () => {
    await wireCards();
    const wrapper = mountView();
    await flushPromises();
    await openEditOnRow(wrapper, 0);
    const form = editForm(wrapper);
    expect(form.text()).toContain("信用额度");
    expect(form.findAllComponents(NInputNumber)[0].props("value")).toBe(50_000);
    expect(form.findAllComponents(NInputNumber)[1].props("value")).toBe(5);
    expect(form.findAllComponents(NInputNumber)[2].props("value")).toBe(25);
    expect(form.text()).toContain("额度使用");
    expect(form.text(), "已用额度按账户币种格式化").toContain(formatAmount(320_000, CNY));
    expect(form.text(), "可用额度 = 额度 + 余额").toContain(formatAmount(4_680_000, CNY));
    expect(form.text()).toContain("使用率 6%");
    expect(form.text()).toContain("下次账单节点");
    const dates = form.text().match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    expect(dates.length, "账单日与还款日各给一个具体日期").toBeGreaterThanOrEqual(2);
  });

  it("编辑弹窗：非信用卡账户不出现档案输入与摘要", async () => {
    await wireCards();
    const wrapper = mountView();
    await flushPromises();
    await openEditOnRow(wrapper, 2);
    const form = editForm(wrapper);
    expect(form.text()).not.toContain("信用额度");
    expect(form.text()).not.toContain("额度使用");
  });

  it("提交编辑：信用卡账户的档案三字段随 PUT 落定（调用事实 + 弹窗关闭效果）", async () => {
    await wireCards();
    const wrapper = mountView();
    await flushPromises();
    await openEditOnRow(wrapper, 0);
    const inputs = editForm(wrapper).findAllComponents(NInputNumber);
    inputs[0].vm.$emit("update:value", 60_000);
    inputs[2].vm.$emit("update:value", null);
    await flushPromises();
    const save = editForm(wrapper)
      .findAll("button")
      .find((b) => b.text() === "保存")!;
    await save.trigger("click");
    await flushPromises();

    const args = lastInvokeArgs("update_account").input as Record<string, unknown>;
    expect(args.credit_limit_cents).toBe(6_000_000);
    expect(args.statement_day).toBe(5);
    expect(args.due_day, "清空的还款日以 null 落定").toBeNull();
    expect(editModal(wrapper).props("show"), "保存成功后关闭弹窗").toBe(false);
  });
});

describe("AccountsView 关联目标账户恢复原编辑能力（#2488 撤销特殊待遇）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
  }

  async function openEditOnRow(wrapper: ReturnType<typeof mount>, index: number) {
    const row = wrapper.findAll(".n-data-table-tbody .n-data-table-tr")[index];
    await row.trigger("contextmenu");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "edit");
    await flushPromises();
  }

  function editNameInput(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NForm)[1].findComponent(NInput);
  }

  function editSaveButton(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NForm)[1]
      .findAll("button")
      .find((b) => b.text() === "保存")!;
  }

  it("目标关联账户：名称输入可用且提交带 name 键（可改名）", async () => {
    goalProgress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1"] }) }),
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances, update_account: null },
      overrides: {
        list_accounts: mockBalances.map((b) => b.account),
        savings_goal_progress: () => Promise.resolve(goalProgress),
      },
    }).ready;
    await useSavingsGoalsStore()
      .refresh()
      .catch(() => {});
    const wrapper = mountView();
    await flushPromises();

    await openEditOnRow(wrapper, 0);
    expect(editNameInput(wrapper).props("disabled")).toBeFalsy();

    await editSaveButton(wrapper).trigger("click");
    await flushPromises();
    const args = lastInvokeArgs("update_account") as {
      id: string;
      input: Record<string, unknown>;
    };
    expect(args.id).toBe("acc-1");
    expect(args.input).toHaveProperty("name", "现金");
    expect(args.input).toHaveProperty("currency_code", "CNY");
  });

  it("普通账户编辑不受影响：名称输入可用（不误伤）", async () => {
    goalProgress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1"] }) }),
    ];
    const wrapper = mountView();
    await flushPromises();

    await openEditOnRow(wrapper, 1);
    expect(editNameInput(wrapper).props("disabled")).toBeFalsy();
  });
});

describe("AccountsView 关联目标账户留在原分组并轻量展示目标标签（#2488）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function bodyRows(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-data-table-tbody .n-data-table-tr");
  }

  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
  }

  async function openEditOnRow(wrapper: ReturnType<typeof mount>, index: number) {
    await wrapper.findAll('button[aria-label="更多操作"]')[index].trigger("click");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "edit");
    await flushPromises();
  }

  it("被活跃目标关联的 bank/other 账户仍在原分组、原类型标签并展示目标标签（删除即变红）", async () => {
    const balances: AccountBalance[] = [
      { account: { ...makeAccount("acc-2", "银行"), type: "bank" }, balance_cents: -500 },
      { account: { ...makeAccount("acc-3", "备用金"), type: "other" }, balance_cents: 700 },
    ];
    goalProgress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", name: "买车基金", account_ids: ["acc-2", "acc-3"] }),
      }),
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: balances },
      overrides: {
        list_accounts: balances.map((b) => b.account),
        savings_goal_progress: () => Promise.resolve(goalProgress),
      },
      refreshReferenceStores: true,
    }).ready;
    await useSavingsGoalsStore()
      .refresh()
      .catch(() => {});
    const wrapper = mountView();
    await flushPromises();
    const cards = wrapper.findAllComponents(NCard);
    expect(
      cards.find((c) => c.props("title") === "攒钱"),
      "不再有独立攒钱分组卡",
    ).toBeUndefined();
    const listCard = cards.find((c) => c.props("title") === "账户列表");
    expect(listCard!.findAll("tbody tr"), "两行都在原账户列表").toHaveLength(2);
    const rows = bodyRows(wrapper);
    expect(rows[0].text()).toContain("银行");
    expect(rows[0].text()).toContain("目标：买车基金");
    expect(rows[0].text()).not.toContain("攒钱");
    expect(rows[1].text()).toContain("其他");
    expect(rows[1].text()).toContain("目标：买车基金");
    const tags = wrapper.findAll('[data-testid="account-goal-tag"]');
    expect(tags).toHaveLength(2);
  });

  it("目标标签可点跳攒钱页（#2552，删除点击接线即红）", async () => {
    goalProgress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1"] }) }),
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances, update_account: null },
      overrides: {
        list_accounts: mockBalances.map((b) => b.account),
        savings_goal_progress: () => Promise.resolve(goalProgress),
      },
    }).ready;
    await useSavingsGoalsStore()
      .refresh()
      .catch(() => {});
    const wrapper = mountView();
    await flushPromises();
    const tag = wrapper.find('[data-testid="account-goal-tag"]');
    expect(tag.exists()).toBe(true);
    expect(tag.element.tagName, "目标标签须为真实按钮以便键盘可达").toBe("BUTTON");
    expect(tag.attributes("aria-label")).toContain("买车基金");
    expect(tag.attributes("title")).toContain("买车基金");
    expect(tag.classes()).toContain("underline-link");
    await tag.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "savingsGoals",
      query: { focus: "goal-1" },
    });
  });

  it("移动档目标标签带 touch-hit-area 触控热区（编号 17）", async () => {
    setFakeMedia({ width: 390 });
    try {
      goalProgress = [
        makeSavingsGoalProgress({
          goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1"] }),
        }),
      ];
      await wireInvokeSeam({
        defaults: { list_account_balances: mockBalances, update_account: null },
        overrides: {
          list_accounts: mockBalances.map((b) => b.account),
          savings_goal_progress: () => Promise.resolve(goalProgress),
        },
      }).ready;
      await useSavingsGoalsStore()
        .refresh()
        .catch(() => {});
      const wrapper = mountView();
      await flushPromises();
      const tag = wrapper.find('[data-testid="account-goal-tag"]');
      expect(tag.exists()).toBe(true);
      expect(tag.classes()).toContain("touch-hit-area");
    } finally {
      setFakeMedia({ width: 1280 });
    }
  });

  it("已归档或已排除的关联账户不显示活跃目标标签", async () => {
    const archivedAcc = { ...makeAccount("acc-arch", "已归档卡"), is_archived: true };
    const excludedAcc = makeAccount("acc-excl", "已排除卡");
    const activeAcc = makeAccount("acc-act", "正常卡");
    const balances: AccountBalance[] = [
      { account: activeAcc, balance_cents: 1000 },
      { account: excludedAcc, balance_cents: 2000 },
      { account: archivedAcc, balance_cents: 3000 },
    ];
    goalProgress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-1",
          name: "买房基金",
          account_ids: ["acc-act", "acc-excl", "acc-arch"],
        }),
        excluded_account_ids: ["acc-excl", "acc-arch"],
      }),
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: balances, update_account: null },
      overrides: {
        list_accounts: balances.map((b) => b.account),
        savings_goal_progress: () => Promise.resolve(goalProgress),
      },
    }).ready;
    await useSavingsGoalsStore()
      .refresh()
      .catch(() => {});
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.findAll('[data-testid="account-goal-tag"]')).toHaveLength(1);
    expect(wrapper.find('[data-testid="account-goal-tag"]').text()).toContain("买房基金");
  });

  it("无绑定不误伤：普通 other 账户仍在原列表原位；目标组空集不渲染空卡", async () => {
    const balances: AccountBalance[] = [
      ...mockBalances,
      { account: { ...makeAccount("acc-3", "备用现金"), type: "other" }, balance_cents: 0 },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: balances },
      overrides: {
        list_accounts: balances.map((b) => b.account),
        savings_goal_progress: () => Promise.resolve(goalProgress),
      },
      refreshReferenceStores: true,
    }).ready;
    await useSavingsGoalsStore()
      .refresh()
      .catch(() => {});
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).not.toContain("攒钱");
    const rows = bodyRows(wrapper);
    expect(rows).toHaveLength(3);
    expect(rows[2].text()).toContain("备用现金");
    expect(rows[2].text()).toContain("其他");
  });

  it("编辑弹窗：目标关联账户的只读类型显示原类型而非「攒钱」", async () => {
    goalProgress = [makeGoalPair({ id: "acc-1" }).progress];
    await useSavingsGoalsStore()
      .refresh()
      .catch(() => {});
    const wrapper = mountView();
    await flushPromises();
    await openEditOnRow(wrapper, 0);
    expect(wrapper.findAllComponents(NForm)[1].findAllComponents(NInput)[1].props("value")).toBe(
      "现金",
    );
  });
});

describe("AccountsView 账户归档（spec #1952 / ADR-0142）", () => {
  const CNY = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };
  const USD = { code: "USD", name: "美元", symbol: "$", decimal_places: 2 };

  let rows: AccountBalance[];

  let plans: ScheduledTransactionWithExt[];

  function seedRows(): AccountBalance[] {
    return [
      { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
      {
        account: { ...makeAccount("acc-2", "银行"), is_archived: true },
        balance_cents: -500,
      },
      {
        account: { ...makeAccount("acc-3", "旧卡"), is_archived: true },
        balance_cents: 2500,
      },
    ];
  }

  async function wireArchiveSeam(
    archiveReject?: unknown,
    hooks?: {
      unarchive?: (args?: Record<string, unknown>) => Promise<unknown>;
      listScheduled?: () => Promise<unknown>;
      listBalances?: () => Promise<unknown>;
    },
  ) {
    await wireInvokeSeam({
      defaults: { list_accounts: rows.map((row) => row.account) },
      overrides: {
        list_account_balances: hooks?.listBalances ?? (() => rows),
        savings_goal_progress: () => Promise.resolve(goalProgress),
        list_scheduled_transactions: hooks?.listScheduled ?? (() => plans),
        list_currencies: [CNY, USD],
        archive_account: (args?: Record<string, unknown>) => {
          if (archiveReject) return Promise.reject(archiveReject);
          const { id } = args as { id: string };
          rows = rows.map((row) =>
            row.account.id === id
              ? { ...row, account: { ...row.account, is_archived: true } }
              : row,
          );
          return Promise.resolve();
        },
        unarchive_account:
          hooks?.unarchive ??
          ((args?: Record<string, unknown>) => {
            const { id } = args as { id: string };
            rows = rows.map((row) =>
              row.account.id === id
                ? { ...row, account: { ...row.account, is_archived: false } }
                : row,
            );
            return Promise.resolve();
          }),
        delete_account: (args?: Record<string, unknown>) => {
          const { id } = args as { id: string };
          rows = rows.filter((row) => row.account.id !== id);
          return Promise.resolve();
        },
      },
      refreshReferenceStores: true,
    }).ready;
    await useSavingsGoalsStore()
      .refresh()
      .catch(() => {});
  }

  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function listCard(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NCard).find((c) => c.props("title") === "账户列表");
  }
  function archivedCard(wrapper: ReturnType<typeof mount>) {
    return wrapper.find('[data-testid="accounts-archived-card"]');
  }
  function archivedSummary(wrapper: ReturnType<typeof mount>) {
    return wrapper.find('[data-testid="accounts-archived-summary"]').text();
  }

  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) =>
        (d.props("options") as Array<{ key?: string }>).some(
          (o) => o.key === "edit" || o.key === "restore",
        ),
      )!;
  }
  function menuKeys(wrapper: ReturnType<typeof mount>) {
    return (rowMenu(wrapper).props("options") as Array<{ key: string }>).map((o) => o.key);
  }
  async function openMenuOnRowButton(wrapper: ReturnType<typeof mount>, index: number) {
    await wrapper.findAll('button[aria-label="更多操作"]')[index].trigger("click");
    await flushPromises();
  }
  async function expandArchived(wrapper: ReturnType<typeof mount>) {
    await wrapper.find('[data-testid="accounts-archived-toggle"]').trigger("click");
    await flushPromises();
  }
  function allRowTexts(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-data-table-tbody .n-data-table-tr").map((tr) => tr.text());
  }

  function dialogText(): string {
    return [...document.body.querySelectorAll(".n-dialog__content")].at(-1)?.textContent ?? "";
  }

  async function openArchiveDialog(wrapper: ReturnType<typeof mount>, index = 0) {
    await openMenuOnRowButton(wrapper, index);
    fireProp(rowMenu(wrapper), "onSelect", "archive");
    await flushPromises();
  }

  function dialogButton(text: string) {
    const buttons = [...document.body.querySelectorAll(".n-dialog__action button")];
    return buttons.filter((b) => b.textContent?.trim() === text).at(-1) as
      | HTMLButtonElement
      | undefined;
  }

  beforeEach(async () => {
    resetToastSink();
    rows = seedRows();
    plans = [];
    await wireArchiveSeam();
  });

  it("已归档行移入页底「已归档」分区：默认折叠、标题显示数量与余额合计，主表只余在用账户", async () => {
    const wrapper = mountView();
    await flushPromises();

    const list = listCard(wrapper)!;
    expect(list.findAll("tbody tr")).toHaveLength(1);
    expect(list.text()).toContain("现金");
    expect(list.text()).not.toContain("银行");

    expect(archivedCard(wrapper).exists()).toBe(true);
    expect(archivedSummary(wrapper)).toContain("2 个账户");
    expect(archivedSummary(wrapper)).toContain(formatAmount(2000, CNY));
    expect(archivedCard(wrapper).findAll("tbody tr")).toHaveLength(0);
    expect(
      wrapper.find('[data-testid="accounts-archived-toggle"]').attributes("aria-expanded"),
    ).toBe("false");
  });

  it("合计按币种各算一份：单币种读法与既有逐字相同，混币种绝不跨币种相加", async () => {
    const wrapper = mountView();
    await flushPromises();
    expect(archivedSummary(wrapper)).toBe(`2 个账户 · 合计 ${formatAmount(2000, CNY)}`);
    wrapper.unmount();

    rows = [
      { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
      {
        account: { ...makeAccount("acc-2", "银行"), is_archived: true },
        balance_cents: 2500,
      },
      {
        account: { ...makeAccount("acc-3", "美元账户"), currency_code: "USD", is_archived: true },
        balance_cents: 5600,
      },
      {
        account: { ...makeAccount("acc-4", "美元旧卡"), currency_code: "USD", is_archived: true },
        balance_cents: 100,
      },
    ];
    await wireArchiveSeam();
    const mixed = mountView();
    await flushPromises();
    const summary = archivedSummary(mixed);
    expect(summary).toContain(`1 个账户 · 合计 ${formatAmount(2500, CNY)}`);
    expect(summary).toContain(`2 个账户 · 合计 ${formatAmount(5700, USD)}`);
    expect(summary).not.toContain(formatAmount(8200, CNY));
    expect(summary).toContain("；");
    await mixed.find('[data-testid="accounts-archived-toggle"]').trigger("click");
    await flushPromises();
    expect(mixed.find('[data-testid="accounts-archived-card"]').text()).toContain(
      formatAmount(2500, CNY),
    );
  });

  it("展开已归档分区：归档行出现且余额按快照原值渲染，合计不变（读数不受收纳影响）", async () => {
    const wrapper = mountView();
    await flushPromises();
    const summaryBefore = archivedSummary(wrapper);

    await expandArchived(wrapper);

    const rowsInArchive = archivedCard(wrapper).findAll("tbody tr");
    expect(rowsInArchive).toHaveLength(2);
    expect(rowsInArchive[0].text()).toContain("银行");
    expect(rowsInArchive[0].text()).toContain(formatAmount(-500, CNY));
    expect(rowsInArchive[1].text()).toContain("旧卡");
    expect(rowsInArchive[1].text()).toContain(formatAmount(2500, CNY));
    expect(archivedSummary(wrapper)).toBe(summaryBefore);
    expect(
      wrapper.find('[data-testid="accounts-archived-toggle"]').attributes("aria-expanded"),
    ).toBe("true");
  });

  it("行菜单：未归档行含「归档」，已归档行含「恢复」与「删除」（编辑 / 调整余额仍须先恢复）", async () => {
    const wrapper = mountView();
    await flushPromises();

    await openMenuOnRowButton(wrapper, 0);
    expect(menuKeys(wrapper)).toEqual([
      "record",
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);

    await expandArchived(wrapper);
    await openMenuOnRowButton(wrapper, 1);
    expect(menuKeys(wrapper)).toEqual(["view", "restore", "menu-divider", "delete"]);
    const archivedOptions = rowMenu(wrapper).props("options") as Array<{ label: string }>;
    expect(archivedOptions[1].label).toBe("恢复");
    expect(archivedOptions[3].label).toBe("删除");
  });

  it("点击「归档」→ 二次确认 → 调用 archive_account，行移入已归档分区", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRowButton(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "archive");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "archive_account")).toBe(false);

    dialogButton("归档")!.click();
    await flushPromises();

    expect(lastInvokeArgs("archive_account")).toMatchObject({ id: "acc-1" });
    expect(listCard(wrapper)!.text()).not.toContain("现金");
    expect(archivedSummary(wrapper)).toContain("3 个账户");
  });

  it("已归档行直接删除：确认文案明示软删除，确认后一步调用 delete_account 并离开已归档分区", async () => {
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);
    await openMenuOnRowButton(wrapper, 1);
    expect(menuKeys(wrapper)).toEqual(["view", "restore", "menu-divider", "delete"]);
    fireProp(rowMenu(wrapper), "onSelect", "delete");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "delete_account")).toBe(false);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "unarchive_account")).toBe(false);

    const text = dialogText();
    expect(text).toContain("银行");
    expect(text).toContain("已归档账户");
    expect(text).toContain("软删除");
    expect(text).toContain("相关交易仍保留");

    dialogButton("删除")!.click();
    await flushPromises();

    expect(lastInvokeArgs("delete_account")).toMatchObject({ id: "acc-2" });
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "unarchive_account")).toBe(false);
    expect(archivedCard(wrapper).text()).not.toContain("银行");
    expect(archivedSummary(wrapper)).toContain("1 个账户");
    expect(listCard(wrapper)!.text()).not.toContain("银行");
  });

  it("点击「恢复」→ 调用 unarchive_account，行回到主表并恢复既有行为", async () => {
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);
    await openMenuOnRowButton(wrapper, 1);
    fireProp(rowMenu(wrapper), "onSelect", "restore");
    await flushPromises();

    expect(lastInvokeArgs("unarchive_account")).toMatchObject({ id: "acc-2" });
    expect(listCard(wrapper)!.text()).toContain("银行");
    expect(archivedSummary(wrapper)).toContain("1 个账户");
    await openMenuOnRowButton(wrapper, 1);
    expect(menuKeys(wrapper)).toEqual([
      "record",
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
  });

  it("归档被活跃目标关联的账户：不再拦截，正常归档移入已归档分区", async () => {
    rows = seedRows();
    goalProgress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1"] }) }),
    ];
    await wireArchiveSeam();
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRowButton(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "archive");
    await flushPromises();
    dialogButton("归档")!.click();
    await flushPromises();

    expect(messageCalls().some((m) => m.method === "success")).toBe(true);
    expect(listCard(wrapper)!.text()).not.toContain("现金");
  });

  it("余额非零：确认框显示当前余额并声明仍计入净资产与余额合计（金额经 formatAmount）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openArchiveDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("现金");
    expect(text).toContain(formatAmount(1000, CNY));
    expect(text).toContain("仍计入净资产与余额合计");
  });

  it("余额为零：确认框不追加余额声明（不制造噪音）", async () => {
    rows = [{ account: makeAccount("acc-zero", "结清借贷"), balance_cents: 0 }];
    await wireArchiveSeam();
    const wrapper = mountView();
    await flushPromises();
    await openArchiveDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("结清借贷");
    expect(text).not.toContain("仍计入净资产与余额合计");
    expect(text).not.toContain(formatAmount(0, CNY));
  });

  it("金额隐私模式：确认框余额同样被掩码（收纳不泄露数字）", async () => {
    const wrapper = mountView();
    await flushPromises();
    const plain = formatAmount(1000, CNY);
    amountPrivacyEnabled.value = true;
    await nextTick();
    await openArchiveDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("••••");
    expect(text).not.toContain(plain);
    amountPrivacyEnabled.value = false;
  });

  it("被未结束计划引用：确认框提示计划数量，确认后归档成功且计划未被停用", async () => {
    plans = [
      makeSubscriptionPlan({ id: "plan-sub", account_id: "acc-1" }),
      makeTransferPlan({ id: "plan-in", account_id: "acc-9" }, "acc-1"),
      makeSubscriptionPlan({ id: "plan-paused", account_id: "acc-1", status: "paused" }),
      makeSubscriptionPlan({ id: "plan-cancelled", account_id: "acc-1", status: "cancelled" }),
      makeSubscriptionPlan({ id: "plan-completed", account_id: "acc-1", status: "completed" }),
      makeSubscriptionPlan({ id: "plan-other", account_id: "acc-9" }),
      makeSubscriptionPlan({ id: "plan-deleted", account_id: "acc-1", is_deleted: true }),
    ];
    const statusesBefore = plans.map((p) => p.core.status);
    const wrapper = mountView();
    await flushPromises();
    await openArchiveDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("3 个未结束的定时计划");
    expect(text).toContain("归档不会停用计划");

    dialogButton("归档")!.click();
    await flushPromises();
    expect(lastInvokeArgs("archive_account")).toMatchObject({ id: "acc-1" });
    expect(listCard(wrapper)!.text()).not.toContain("现金");
    expect(archivedSummary(wrapper)).toContain("3 个账户");

    expect(
      mockInvoke.mock.calls.some(([cmd]) => cmd === "update_scheduled_transaction_status"),
    ).toBe(false);
    expect(plans.map((p) => p.core.status)).toEqual(statusesBefore);
  });

  it("归档前后余额与合计读数完全一致：行集只重排、金额一字不动", async () => {
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);
    const rowsBefore = allRowTexts(wrapper);
    const summaryBefore = archivedSummary(wrapper);
    expect(summaryBefore).toContain("2 个账户");
    expect(summaryBefore).toContain(formatAmount(2000, CNY));

    await openArchiveDialog(wrapper, 0);
    dialogButton("归档")!.click();
    await flushPromises();

    expect(allRowTexts(wrapper)).toEqual(rowsBefore);
    expect(archivedSummary(wrapper)).toContain("3 个账户");
    expect(archivedSummary(wrapper)).toContain(formatAmount(3000, CNY));
    expect(archivedCard(wrapper).text()).toContain(formatAmount(1000, CNY));
  });

  it("连点恢复两行：两次成功提示互不吞、归档表在途有 loading（#2541 删除即变红）", async () => {
    const gates: Record<string, ReturnType<typeof deferred<unknown>>> = {
      "acc-2": deferred<unknown>(),
      "acc-3": deferred<unknown>(),
    };
    await wireArchiveSeam(undefined, {
      unarchive: (args) => {
        const { id } = args as { id: string };
        return gates[id]!.promise.then(() => {
          rows = rows.map((row) =>
            row.account.id === id
              ? { ...row, account: { ...row.account, is_archived: false } }
              : row,
          );
        });
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);

    await openMenuOnRowButton(wrapper, 1);
    fireProp(rowMenu(wrapper), "onSelect", "restore");
    await flushPromises();
    await openMenuOnRowButton(wrapper, 2);
    fireProp(rowMenu(wrapper), "onSelect", "restore");
    await flushPromises();

    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "unarchive_account")).toHaveLength(2);
    const archivedTable = wrapper.findAllComponents(NDataTable).at(-1)!;
    expect(archivedTable.props("loading"), "恢复在途时已归档表有 loading").toBe(true);

    gates["acc-3"]!.resolve(undefined);
    await flushPromises();
    gates["acc-2"]!.resolve(undefined);
    await flushPromises();

    expect(
      messageCalls().filter((m) => m.method === "success"),
      "先行恢复的成功提示不被后行覆盖吞掉",
    ).toHaveLength(2);
    expect(listCard(wrapper)!.text()).toContain("银行");
    expect(listCard(wrapper)!.text()).toContain("旧卡");
  });

  it("归档表刷新时绑定 loading（#2541）", async () => {
    const refreshGate = deferred<unknown>();
    let balanceCalls = 0;
    await wireArchiveSeam(undefined, {
      listBalances: () => {
        balanceCalls += 1;
        return balanceCalls === 1 ? Promise.resolve(rows) : refreshGate.promise.then(() => rows);
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);
    await openMenuOnRowButton(wrapper, 1);
    fireProp(rowMenu(wrapper), "onSelect", "restore");
    await vi.waitFor(() => expect(balanceCalls).toBeGreaterThanOrEqual(2));

    const archivedTable = wrapper.findAllComponents(NDataTable).at(-1)!;
    expect(archivedTable.props("loading"), "刷新中已归档表 loading 与主表一致").toBe(true);
    refreshGate.resolve(undefined);
    await flushPromises();
    expect(archivedTable.props("loading")).toBe(false);
  });

  it("恢复失败带统一「恢复失败:」前缀、归档失败带「归档失败:」前缀（#2541）", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    await wireArchiveSeam(undefined, {
      unarchive: () => Promise.reject(new Error("恢复时炸了")),
    });
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);
    await openMenuOnRowButton(wrapper, 1);
    fireProp(rowMenu(wrapper), "onSelect", "restore");
    await flushPromises();
    expect(sink.error).toHaveBeenCalledWith("恢复失败: 恢复时炸了");
    wrapper.unmount();

    await wireArchiveSeam(new Error("归档时炸了"));
    const archiveWrapper = mountView();
    await flushPromises();
    await openMenuOnRowButton(archiveWrapper, 0);
    fireProp(rowMenu(archiveWrapper), "onSelect", "archive");
    await flushPromises();
    dialogButton("归档")!.click();
    await flushPromises();
    expect(sink.error).toHaveBeenCalledWith("归档失败: 归档时炸了");
  });

  it("归档确认框准备中重复触发只拉一次计划列表（#2541 防重入）", async () => {
    const gate = deferred<unknown>();
    await wireArchiveSeam(undefined, {
      listScheduled: () => gate.promise.then(() => plans),
    });
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRowButton(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "archive");
    await flushPromises();
    await openMenuOnRowButton(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "archive");
    await flushPromises();

    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_scheduled_transactions"),
      "准备中第二次触发被挡、只打开一个确认框",
    ).toHaveLength(1);
    gate.resolve(undefined);
    await flushPromises();
    expect(dialogText()).toContain("现金");
  });

  async function openDeleteDialog(wrapper: ReturnType<typeof mount>, index = 0) {
    await openMenuOnRowButton(wrapper, index);
    fireProp(rowMenu(wrapper), "onSelect", "delete");
    await flushPromises();
  }

  it("删除非零余额账户：确认框明示退出净资产后果并引导改用归档（#2545 删除即变红）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openDeleteDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("现金");
    expect(text).toContain(formatAmount(1000, CNY));
    expect(text).toContain("退出净资产");
    expect(text).toContain("改用「归档」");
    expect(text).not.toContain("定时计划");
    expect(text).not.toContain("攒钱目标");
  });

  it("删除零余额、无计划、无目标账户：确认框不出现多余风险警示（#2545）", async () => {
    rows = [{ account: makeAccount("acc-zero", "结清账户"), balance_cents: 0 }];
    await wireArchiveSeam();
    const wrapper = mountView();
    await flushPromises();
    await openDeleteDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("结清账户");
    expect(text).toContain("相关交易仍保留");
    expect(text).not.toContain("退出净资产");
    expect(text).not.toContain("定时计划");
    expect(text).not.toContain("攒钱目标");
    expect(text).not.toContain("改用「归档」");
  });

  it("删除被未结束计划指向且被活跃目标关联的账户：逐项明示计划与目标排除后果（#2545 删除即变红）", async () => {
    plans = [makeSubscriptionPlan({ id: "plan-sub", account_id: "acc-1", note: "视频会员" })];
    goalProgress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", name: "买车基金", account_ids: ["acc-1"] }),
      }),
    ];
    await wireArchiveSeam();
    const wrapper = mountView();
    await flushPromises();
    await openDeleteDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("1 个未结束的定时计划");
    expect(text).toContain("买车基金");
    expect(text).toContain("自动排除");
  });

  it("归档确认框列出受影响计划名称（前 5 条）并可点达定时计划定位首个计划（#2550 删除即变红）", async () => {
    plans = [
      makeSubscriptionPlan({ id: "plan-1", account_id: "acc-1", note: "视频会员" }),
      makeSubscriptionPlan({ id: "plan-2", account_id: "acc-1", note: "云存储" }),
      makeSubscriptionPlan({ id: "plan-3", account_id: "acc-1", note: "健身房" }),
      makeSubscriptionPlan({ id: "plan-4", account_id: "acc-1", note: "杂志" }),
      makeSubscriptionPlan({ id: "plan-5", account_id: "acc-1", note: "播客" }),
      makeSubscriptionPlan({ id: "plan-6", account_id: "acc-1", note: "第六个计划" }),
    ];
    const wrapper = mountView();
    await flushPromises();
    await openArchiveDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("6 个未结束的定时计划");
    expect(text).toContain("视频会员");
    expect(text).toContain("播客");
    expect(text).not.toContain("第六个计划");

    const goButton = [
      ...document.body.querySelectorAll<HTMLElement>(".n-dialog__content button"),
    ].find((b) => b.textContent?.includes("前往定时计划"))!;
    expect(goButton, "确认框内有前往定时计划入口").toBeTruthy();
    goButton.click();
    await flushPromises();
    expect(pushMock).toHaveBeenCalledWith({
      name: "scheduled",
      query: { focus: "plan-1", tab: "subscriptions" },
    });
  });

  it("计划列表加载失败时归档/删除确认框显式警示，不静默省略风险行（#2529 S4）", async () => {
    await wireArchiveSeam(undefined, {
      listScheduled: () => Promise.reject(new Error("计划拉取失败")),
    });
    const wrapper = mountView();
    await flushPromises();
    await openArchiveDialog(wrapper, 0);
    expect(dialogText()).toContain("定时计划加载失败");
    expect(dialogText()).toContain("请先核对后再继续");
  });

  it("无备注计划在受影响列表中带类型与金额区分，不只显类型名（#2529 S3）", async () => {
    plans = [
      makeTransferPlan(
        { id: "plan-t1", account_id: "acc-1", note: null, amount_cents: 50000 },
        "acc-2",
      ),
      makeTransferPlan(
        { id: "plan-t2", account_id: "acc-1", note: null, amount_cents: 80000 },
        "acc-2",
      ),
    ];
    await wireArchiveSeam();
    const wrapper = mountView();
    await flushPromises();
    await openArchiveDialog(wrapper, 0);
    const text = dialogText();
    expect(text).toContain(formatAmount(50000, CNY));
    expect(text).toContain(formatAmount(80000, CNY));
  });

  it("归档绑活跃目标的账户：确认框追加目标自动排除提示（#2550 删除即变红）", async () => {
    goalProgress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", name: "买车基金", account_ids: ["acc-1"] }),
      }),
    ];
    await wireArchiveSeam();
    const wrapper = mountView();
    await flushPromises();
    await openArchiveDialog(wrapper, 0);

    const text = dialogText();
    expect(text).toContain("买车基金");
    expect(text).toContain("自动排除");
    expect(text).toContain("目标进度");
  });

  it("新建账户在途重复点击只发一次 create_account（issue #2299）", async () => {
    const gate = deferred<string>();
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances },
      overrides: {
        list_accounts: mockBalances.map((b) => b.account),
        savings_goal_progress: () => Promise.resolve(goalProgress),
        create_account: () => gate.promise,
      },
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "账户名称")!;
    await nameInput.setValue("新账户");
    const addButton = wrapper.findAll("button").find((b) => b.text() === "添加")!;
    void addButton.trigger("click");
    void addButton.trigger("click");
    gate.resolve("acc-new");
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_account")).toHaveLength(1);
  });
});

describe("AccountsView 类型与初始余额 hint、信用卡已用%口径（#2308）", () => {
  function mountTopView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  it("新建表单显示所选账户类型含义与初始余额填写口径", async () => {
    const wrapper = mountTopView();
    await flushPromises();
    expect(wrapper.get('[data-testid="account-type-hint"]').text()).toContain("现钞");
    expect(wrapper.get('[data-testid="account-initial-hint"]').text()).toContain("填负数");
  });

  it("余额列头带已用%口径 ⓘ", async () => {
    const creditBalances: AccountBalance[] = [
      {
        account: {
          ...makeAccount("acc-credit", "招行信用卡"),
          type: "credit",
          credit_limit_cents: 5_000_000,
          statement_day: 5,
          due_day: 25,
        },
        balance_cents: -320_000,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: creditBalances, update_account: null },
      overrides: { list_accounts: creditBalances.map((b) => b.account) },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountTopView();
    await flushPromises();
    expect(wrapper.find('[data-testid="credit-utilization-info"]').exists()).toBe(true);
  });
});

describe("AccountsView 调整余额目标输入实时更新（#2530）", () => {
  const CNY = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };

  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  async function openAdjustOnFirstRow(wrapper: ReturnType<typeof mount>) {
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    const menu = wrapper
      .findAllComponents(NDropdown)
      .find((d) =>
        (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "adjust-balance"),
      )!;
    fireProp(menu, "onSelect", "adjust-balance");
    await flushPromises();
  }

  it("键入目标余额未失焦时差额预览即实时更新且「确认调整」可用（删除即变红）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openAdjustOnFirstRow(wrapper);

    const adjustForm = wrapper.findAllComponents(NForm).at(-1)!;
    const targetInput = adjustForm.findComponent(NInputNumber);
    expect(
      targetInput.props("precision"),
      "目标余额输入不得设 precision（设后输入不实时派发）",
    ).toBeUndefined();

    await targetInput.find("input").setValue("-20");
    await flushPromises();

    expect(adjustForm.text()).toContain("将转出");
    expect(adjustForm.text()).toContain(formatAmount(3000, CNY));
    const confirm = adjustForm.findAll("button").find((b) => b.text() === "确认调整")!;
    expect(confirm.attributes("disabled"), "未失焦时确认按钮即应可用").toBeUndefined();
  });
});

describe("AccountsView 编辑/调整弹窗 label-width（#2538）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  async function openModalOnFirstRow(wrapper: ReturnType<typeof mount>, key: string) {
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    const menu = wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === key))!;
    fireProp(menu, "onSelect", key);
    await flushPromises();
  }

  it("桌面档编辑与调整弹窗 NForm 均设 label-width=auto，控件左缘对齐（删除接线即变红）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openModalOnFirstRow(wrapper, "edit");
    expect(wrapper.findAllComponents(NForm).at(-1)!.props("labelWidth")).toBe("auto");
    await openModalOnFirstRow(wrapper, "adjust-balance");
    expect(wrapper.findAllComponents(NForm).at(-1)!.props("labelWidth")).toBe("auto");
  });

  it("移动档两弹窗不设 label-width（上置标签不受影响）", async () => {
    setFakeMedia({ width: 600 });
    try {
      const wrapper = mountView();
      await flushPromises();
      await openModalOnFirstRow(wrapper, "edit");
      expect(wrapper.findAllComponents(NForm).at(-1)!.props("labelWidth")).toBeUndefined();
      await openModalOnFirstRow(wrapper, "adjust-balance");
      expect(wrapper.findAllComponents(NForm).at(-1)!.props("labelWidth")).toBeUndefined();
    } finally {
      setFakeMedia({ width: 1280 });
    }
  });
});

describe("AccountsView 调整余额差额行布局稳定（#2539）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function deltaItem(wrapper: ReturnType<typeof mount>) {
    const form = wrapper.findAllComponents(NForm).at(-1)!;
    return form.findAllComponents(NFormItem).find((i) => i.props("label") === "差额")!;
  }

  async function openAdjust(wrapper: ReturnType<typeof mount>) {
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    const menu = wrapper
      .findAllComponents(NDropdown)
      .find((d) =>
        (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "adjust-balance"),
      )!;
    fireProp(menu, "onSelect", "adjust-balance");
    await flushPromises();
  }

  function targetNumber(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NForm).at(-1)!.findComponent(NInputNumber);
  }

  it("打开/输入/清零全程「差额」标签常驻且空态有占位、无孤立标签（删除即变红）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openAdjust(wrapper);

    expect(deltaItem(wrapper).props("showLabel"), "show-label 不随差额文本动态开关").not.toBe(
      false,
    );
    expect(deltaItem(wrapper).find(".n-form-item-label").text()).toBe("差额");
    expect(deltaItem(wrapper).text()).toContain("—");

    targetNumber(wrapper).vm.$emit("update:value", 20);
    await flushPromises();
    expect(deltaItem(wrapper).props("showLabel")).not.toBe(false);
    expect(deltaItem(wrapper).find(".n-form-item-label").text()).toBe("差额");
    expect(deltaItem(wrapper).text()).toContain("将从");

    targetNumber(wrapper).vm.$emit("update:value", 10);
    await flushPromises();
    expect(deltaItem(wrapper).props("showLabel")).not.toBe(false);
    expect(deltaItem(wrapper).find(".n-form-item-label").text()).toBe("差额");
    expect(deltaItem(wrapper).text()).toContain("余额已等于目标值");

    targetNumber(wrapper).vm.$emit("update:value", null);
    await flushPromises();
    expect(deltaItem(wrapper).find(".n-form-item-label").text()).toBe("差额");
    expect(deltaItem(wrapper).text()).toContain("—");
  });
});

describe("AccountsView 信用卡字段越界防护与回车提交（#2540）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function callsOf(cmd: string) {
    return mockInvoke.mock.calls.filter(([c]) => c === cmd).length;
  }

  async function openModalOnFirstRow(wrapper: ReturnType<typeof mount>, key: string) {
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    const menu = wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === key))!;
    fireProp(menu, "onSelect", key);
    await flushPromises();
  }

  it("新增与编辑表单：信用额度 min=0、账单日/还款日 min=1 max=31", async () => {
    const creditBalances: AccountBalance[] = [
      {
        account: {
          ...makeAccount("acc-credit", "招行信用卡"),
          type: "credit",
          credit_limit_cents: 5_000_000,
          statement_day: 5,
          due_day: 25,
        },
        balance_cents: -320_000,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: creditBalances, update_account: null },
      overrides: { list_accounts: creditBalances.map((b) => b.account) },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    wrapper.findAllComponents(NSelect)[0].vm.$emit("update:value", "credit");
    await flushPromises();
    const createInputs = wrapper.findAllComponents(NForm)[0].findAllComponents(NInputNumber);
    expect(createInputs[1].props("min")).toBe(0);
    expect(createInputs[2].props("min")).toBe(1);
    expect(createInputs[2].props("max")).toBe(31);
    expect(createInputs[3].props("min")).toBe(1);
    expect(createInputs[3].props("max")).toBe(31);

    await openModalOnFirstRow(wrapper, "edit");
    const editInputs = wrapper.findAllComponents(NForm).at(-1)!.findAllComponents(NInputNumber);
    expect(editInputs[0].props("min")).toBe(0);
    expect(editInputs[1].props("min")).toBe(1);
    expect(editInputs[1].props("max")).toBe(31);
    expect(editInputs[2].props("min")).toBe(1);
    expect(editInputs[2].props("max")).toBe(31);
  });

  it("三表单回车（submit 事件）可提交且主按钮为 submit 型（删除即变红）", async () => {
    await wireInvokeSeam({
      defaults: {
        list_account_balances: mockBalances,
        create_account: "acc-new",
        update_account: null,
        adjust_account_balance: null,
      },
      overrides: { list_accounts: mockBalances.map((b) => b.account) },
    }).ready;
    const wrapper = mountView();
    await flushPromises();

    const createForm = wrapper.findAllComponents(NForm)[0];
    const addBtn = createForm.findAll("button").find((b) => b.text() === "添加")!;
    expect(addBtn.attributes("type")).toBe("submit");
    await wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "账户名称")!
      .setValue("新户");
    await createForm.find("form").trigger("submit");
    await flushPromises();
    expect(callsOf("create_account")).toBe(1);

    await openModalOnFirstRow(wrapper, "edit");
    const editForm = wrapper.findAllComponents(NForm).at(-1)!;
    const saveBtn = editForm.findAll("button").find((b) => b.text() === "保存")!;
    expect(saveBtn.attributes("type")).toBe("submit");
    await editForm.find("form").trigger("submit");
    await flushPromises();
    expect(callsOf("update_account")).toBe(1);

    await openModalOnFirstRow(wrapper, "adjust-balance");
    const adjustForm = wrapper.findAllComponents(NForm).at(-1)!;
    const confirmBtn = adjustForm.findAll("button").find((b) => b.text() === "确认调整")!;
    expect(confirmBtn.attributes("type")).toBe("submit");
    adjustForm.findComponent(NInputNumber).vm.$emit("update:value", 20);
    await flushPromises();
    await adjustForm.find("form").trigger("submit");
    await flushPromises();
    expect(callsOf("adjust_account_balance")).toBe(1);
  });

  it("调整余额零差额时回车不提交（守卫保留）", async () => {
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances, adjust_account_balance: null },
      overrides: { list_accounts: mockBalances.map((b) => b.account) },
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    await openModalOnFirstRow(wrapper, "adjust-balance");
    const adjustForm = wrapper.findAllComponents(NForm).at(-1)!;
    adjustForm.findComponent(NInputNumber).vm.$emit("update:value", 10);
    await flushPromises();
    await adjustForm.find("form").trigger("submit");
    await flushPromises();
    expect(callsOf("adjust_account_balance")).toBe(0);
  });
});

describe("AccountsView 编辑弹窗类型/币种限制可见（#2549）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  async function openEdit(wrapper: ReturnType<typeof mount>) {
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    const menu = wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
    fireProp(menu, "onSelect", "edit");
    await flushPromises();
  }

  async function wireTxTotal(total: number) {
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances, update_account: null },
      overrides: {
        list_accounts: mockBalances.map((b) => b.account),
        list_transactions: () => ({ items: total > 0 ? [{ id: "txn-1" }] : [], total }),
      },
      refreshReferenceStores: true,
    }).ready;
  }

  it("已有交易账户：类型与币种限制原因可见且币种不可选（删除接线即变红）", async () => {
    await wireTxTotal(1);
    const wrapper = mountView();
    await flushPromises();
    await openEdit(wrapper);

    const form = wrapper.findAllComponents(NForm).at(-1)!;
    expect(form.find('[data-testid="account-edit-type-hint"]').text()).toContain("不可");
    expect(form.find('[data-testid="account-edit-currency-hint"]').text()).toContain("已有交易");
    const currencySelect = form.findAllComponents(NSelect)[0];
    expect(currencySelect.props("disabled"), "已有交易时币种选择器禁用").toBe(true);
  });

  it("币种探测未完成时选择器先禁用，探测成功且零交易后才启用（#2529 S2）", async () => {
    const gate = deferred<unknown>();
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances, update_account: null },
      overrides: {
        list_accounts: mockBalances.map((b) => b.account),
        list_transactions: () => gate.promise,
      },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    await openEdit(wrapper);

    const form = wrapper.findAllComponents(NForm).at(-1)!;
    expect(form.findAllComponents(NSelect)[0].props("disabled"), "探测期间币种禁用").toBe(true);
    expect(form.find('[data-testid="account-edit-currency-hint"]').text()).toContain("已有交易");

    gate.resolve({ items: [], total: 0 });
    await flushPromises();
    expect(form.findAllComponents(NSelect)[0].props("disabled")).toBeFalsy();
  });

  it("币种探测失败时保持禁用并显示锁定提示，不静默放行（#2529 S2）", async () => {
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances, update_account: null },
      overrides: {
        list_accounts: mockBalances.map((b) => b.account),
        list_transactions: () => Promise.reject(new Error("探测失败")),
      },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    await openEdit(wrapper);
    await flushPromises();

    const form = wrapper.findAllComponents(NForm).at(-1)!;
    expect(form.findAllComponents(NSelect)[0].props("disabled"), "探测失败币种仍禁用").toBe(true);
    expect(form.find('[data-testid="account-edit-currency-hint"]').text()).toContain("已有交易");
  });

  it("无交易账户：币种可选但将受限的规则前置可见，类型限制说明常驻", async () => {
    await wireTxTotal(0);
    const wrapper = mountView();
    await flushPromises();
    await openEdit(wrapper);

    const form = wrapper.findAllComponents(NForm).at(-1)!;
    expect(form.find('[data-testid="account-edit-type-hint"]').text()).toContain("不可");
    expect(form.find('[data-testid="account-edit-currency-hint"]').text()).toContain("不可更改");
    const currencySelect = form.findAllComponents(NSelect)[0];
    expect(currencySelect.props("disabled")).toBeFalsy();
  });
});

describe("AccountsView 余额列排序（#2303）", () => {
  it("余额列头可排序（首击降序、再击升序）", async () => {
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances },
      overrides: { list_accounts: mockBalances.map((b) => b.account) },
    }).ready;
    const wrapper = mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
    await flushPromises();
    const rows = () => wrapper.findAll(".n-data-table-tbody .n-data-table-tr");
    expect(rows()[0]!.text()).toContain("现金");
    const th = wrapper.findAll("th").find((el) => el.text().includes("余额"))!;
    await th.trigger("click");
    await flushPromises();
    expect(rows()[0]!.text()).toContain("现金");
    await th.trigger("click");
    await flushPromises();
    expect(rows()[0]!.text()).toContain("银行");
  });
});

describe("AccountsView 已归档汇总按钮不溢出（#2531）", () => {
  it("移动档多币种归档汇总：折叠按钮限宽可换行，全部币种合计在按钮内可见", async () => {
    setFakeMedia({ width: 600 });
    const USD = { code: "USD", name: "美元", symbol: "$", decimal_places: 2 };
    const balances: AccountBalance[] = [
      { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
      {
        account: { ...makeAccount("acc-2", "银行"), is_archived: true },
        balance_cents: 2500,
      },
      {
        account: { ...makeAccount("acc-3", "美元账户"), currency_code: "USD", is_archived: true },
        balance_cents: 5600,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: balances },
      overrides: {
        list_accounts: balances.map((b) => b.account),
        list_currencies: [{ code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 }, USD],
      },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
    await flushPromises();
    const toggle = wrapper.get('[data-testid="accounts-archived-toggle"]');
    const el = toggle.element as HTMLElement;
    expect(el.style.maxWidth).toBe("100%");
    expect(el.style.height).toBe("auto");
    expect(el.style.textAlign).toBe("left");
    const summary = toggle.get('[data-testid="accounts-archived-summary"]');
    expect((summary.element as HTMLElement).style.whiteSpace).toBe("normal");
    expect(toggle.text()).toContain(
      formatAmount(2500, { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 }),
    );
    expect(toggle.text()).toContain(formatAmount(5600, USD));
  });
});

describe("AccountsView 移动档新增账户弹窗吸底（#2532）", () => {
  it("移动档：类型/初始余额提示入表单紧邻字段，「添加」经 margin-top:auto 吸底（删除即变红）", async () => {
    setFakeMedia({ width: 600 });
    const wrapper = mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
    await flushPromises();
    await wrapper.get('[data-testid="account-create-open"]').trigger("click");
    await flushPromises();
    const createForm = wrapper.findAllComponents(NForm)[0];
    const typeHint = createForm.get('[data-testid="account-type-hint"]');
    const initialHint = createForm.get('[data-testid="account-initial-hint"]');
    const formEl = createForm.element as HTMLElement;
    const labels = [...formEl.querySelectorAll(".n-form-item")].map(
      (el) => el.querySelector(".n-form-item-label")?.textContent?.trim() ?? "",
    );
    expect(labels).toContain("类型");
    const typeHintEl = typeHint.element as HTMLElement;
    const typeItemLabel = [...formEl.querySelectorAll(".n-form-item-label")].find((el) =>
      el.textContent?.includes("类型"),
    )!;
    expect(
      typeItemLabel.compareDocumentPosition(typeHintEl) & Node.DOCUMENT_POSITION_FOLLOWING,
      "类型提示须紧跟类型字段之后、同表单内",
    ).toBeTruthy();
    const currencyLabel = [...formEl.querySelectorAll(".n-form-item-label")].find((el) =>
      el.textContent?.includes("币种"),
    )!;
    expect(
      typeHintEl.compareDocumentPosition(currencyLabel) & Node.DOCUMENT_POSITION_FOLLOWING,
      "类型提示须在币种字段之前（紧邻类型而非沉底）",
    ).toBeTruthy();
    expect(initialHint.text().length).toBeGreaterThan(0);
    const addButton = createForm.findAll("button").find((b) => b.text() === "添加")!;
    expect((addButton.element as HTMLElement).style.marginTop).toBe("auto");
    expect(
      (initialHint.element as HTMLElement).compareDocumentPosition(
        addButton.element as HTMLElement,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("桌面档不变：提示仍在表单外、「添加」不吸底", async () => {
    setFakeMedia({ width: 1280 });
    const wrapper = mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
    await flushPromises();
    const createForm = wrapper.findAllComponents(NForm)[0];
    expect(createForm.find('[data-testid="account-type-hint"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="account-type-hint"]').text().length).toBeGreaterThan(0);
    const addButton = createForm.findAll("button").find((b) => b.text() === "添加")!;
    expect((addButton.element as HTMLElement).style.marginTop).toBe("");
  });
});

describe("AccountsView 主表空态双态（#2534）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  it("全部已归档：主表空态不空白，显示去下方展开恢复的指引", async () => {
    const balances: AccountBalance[] = [
      {
        account: { ...makeAccount("acc-2", "银行"), is_archived: true },
        balance_cents: -500,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: balances },
      overrides: { list_accounts: balances.map((b) => b.account) },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    const guide = wrapper.get('[data-testid="accounts-all-archived-guide"]');
    expect(guide.text()).toContain("已归档");
    expect(guide.text()).toContain("展开");
    expect(wrapper.find('[data-testid="accounts-empty-guide"]').exists()).toBe(false);
  });

  it("全空态分端文案：移动档与「+ 新增账户」按钮一致，桌面档仍指「添加」", async () => {
    await wireInvokeSeam({
      defaults: { list_account_balances: [] },
      overrides: { list_accounts: [] },
      refreshReferenceStores: true,
    }).ready;
    setFakeMedia({ width: 600 });
    const mobile = mountView();
    await flushPromises();
    expect(mobile.get('[data-testid="accounts-empty-guide"]').text()).toContain("+ 新增账户");
    mobile.unmount();

    setFakeMedia({ width: 1280 });
    const desktop = mountView();
    await flushPromises();
    expect(desktop.get('[data-testid="accounts-empty-guide"]').text()).toContain("「添加」");
    expect(desktop.get('[data-testid="accounts-empty-guide"]').text()).not.toContain("+ 新增账户");
  });
});

describe("AccountsView 触控热区 ≥48px（#2535）", () => {
  function hitHeight(el: HTMLElement, basePx: number): number {
    const inset = el.style.getPropertyValue("--touch-hit-inset").trim();
    const vertical = Number.parseFloat(inset.split(/\s+/)[0] ?? "0");
    return basePx + 2 * Math.abs(vertical);
  }

  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  it("移动档：「+ 新增账户」与已归档按钮挂 touch-hit-area 且外扩后命中高 ≥48px", async () => {
    setFakeMedia({ width: 600 });
    const balances: AccountBalance[] = [
      { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
      {
        account: { ...makeAccount("acc-2", "银行"), is_archived: true },
        balance_cents: -500,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: balances },
      overrides: { list_accounts: balances.map((b) => b.account) },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    const openBtn = wrapper.get('[data-testid="account-create-open"]');
    expect(openBtn.classes()).toContain("touch-hit-area");
    expect(hitHeight(openBtn.element as HTMLElement, 34)).toBeGreaterThanOrEqual(48);
    const toggle = wrapper.get('[data-testid="accounts-archived-toggle"]');
    expect(toggle.classes()).toContain("touch-hit-area");
    expect(hitHeight(toggle.element as HTMLElement, 28)).toBeGreaterThanOrEqual(48);
  });

  it("触控轴（coarse）：AccountLink 挂外扩热区达 ≥48px；指针轴不挂", async () => {
    setFakeMedia({ width: 1280, hover: "none", pointer: "coarse" });
    const touchWrapper = mountView();
    await flushPromises();
    const touchLink = touchWrapper.findAllComponents(AccountLink)[0];
    expect(touchLink.find("button").classes()).toContain("touch-hit-area");
    expect(hitHeight(touchLink.find("button").element as HTMLElement, 22)).toBeGreaterThanOrEqual(
      48,
    );
    touchWrapper.unmount();

    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const pointerWrapper = mountView();
    await flushPromises();
    const pointerLink = pointerWrapper.findAllComponents(AccountLink)[0];
    expect(pointerLink.find("button").classes()).not.toContain("touch-hit-area");
  });
});

describe("AccountsView 新建默认币种与汇率直达（#2551）", () => {
  const CNY = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };
  const USD = { code: "USD", name: "美元", symbol: "$", decimal_places: 2 };

  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  async function wireCurrencies() {
    await wireInvokeSeam({
      defaults: { list_account_balances: mockBalances },
      overrides: {
        list_accounts: mockBalances.map((b) => b.account),
        list_currencies: [CNY, USD],
      },
      refreshReferenceStores: true,
    }).ready;
  }

  it("新建币种初始值跟随系统默认币种（删除即变红：写死 CNY 时初始值断言须失败）", async () => {
    const app = useAppStore();
    app.setDefaultCurrency("USD");
    try {
      await wireCurrencies();
      const wrapper = mountView();
      await flushPromises();
      const createForm = wrapper.findAllComponents(NForm)[0];
      const currencySelect = createForm.findAllComponents(NSelect)[1];
      expect(currencySelect.props("value")).toBe("USD");
      expect(currencySelect.props("value")).toBe(app.defaultCurrency);
    } finally {
      app.setDefaultCurrency("CNY");
    }
  });

  it("选外币（非默认币种）后出现去设置汇率入口，一键直达 /settings?tab=currencies", async () => {
    const app = useAppStore();
    app.setDefaultCurrency("CNY");
    await wireCurrencies();
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="account-currency-rate-link"]').exists()).toBe(false);
    const createForm = wrapper.findAllComponents(NForm)[0];
    createForm.findAllComponents(NSelect)[1].vm.$emit("update:value", "USD");
    await flushPromises();
    const link = wrapper.get('[data-testid="account-currency-rate-link"]');
    expect(link.text()).toContain("汇率");
    await link.trigger("click");
    await flushPromises();
    expect(pushMock).toHaveBeenCalledWith({ name: "settings", query: { tab: "currencies" } });
  });
});

describe("AccountsView 行菜单快捷记账/还款（#2566）", () => {
  function mountView() {
    return mount(NDialogProvider, {
      slots: { default: () => h(AccountsView) },
    });
  }

  function bodyRows(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-data-table-tbody .n-data-table-tr");
  }

  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
  }

  async function openMenuOnRow(wrapper: ReturnType<typeof mount>, index = 0) {
    await bodyRows(wrapper)[index].trigger("contextmenu");
    await flushPromises();
  }

  function createModal(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NModal)
      .find((m) => String(m.props("title") ?? "").startsWith("记一笔"))!;
  }

  function balancesCalls() {
    return mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_account_balances").length;
  }

  it("点普通账户「记一笔」：开窗 kind=expense 且账户已预填当前账户", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 1);
    fireProp(rowMenu(wrapper), "onSelect", "record");
    await flushPromises();

    expect(createModal(wrapper).props("show")).toBe(true);
    const form = wrapper.findComponent(TransactionForm);
    expect(form.props("kind")).toBe("expense");
    expect(form.props("preset")).toEqual({ accountId: "acc-2" });
    const accountSelect = form.findComponent(ExpenseIncomeForm).findAllComponents(NSelect)[1];
    expect(accountSelect.props("value")).toBe("acc-2");
  });

  it("预填后切收入仍保账户", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "record");
    await flushPromises();

    const form = wrapper.findComponent(TransactionForm);
    const switcher = form.get('[data-testid="create-kind-switcher"]');
    const incomeBtn = switcher.findAll("button").find((b) => b.text().trim() === "收入")!;
    await incomeBtn.trigger("click");
    await flushPromises();

    const incomeCategory = wrapper.findComponent(TransactionForm).findComponent(ExpenseIncomeForm);
    expect(incomeCategory.props("kind")).toBe("income");
    expect(incomeCategory.findAllComponents(NSelect)[1].props("value")).toBe("acc-1");
  });

  it("点信用卡「还款」：开窗 kind=transfer、转入=当前卡、转出为空、转入候选限同币种", async () => {
    const cardBalances: AccountBalance[] = [
      {
        account: { ...makeAccount("acc-card", "信用卡"), type: "credit" },
        balance_cents: -8000,
      },
      { account: makeAccount("acc-1", "现金"), balance_cents: 1000 },
      {
        account: { ...makeAccount("acc-usd", "美元户"), currency_code: "USD" },
        balance_cents: 200,
      },
    ];
    await wireInvokeSeam({
      defaults: { list_account_balances: cardBalances },
      overrides: { list_accounts: cardBalances.map((b) => b.account) },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "repay");
    await flushPromises();

    expect(createModal(wrapper).props("show")).toBe(true);
    const form = wrapper.findComponent(TransactionForm);
    expect(form.props("kind")).toBe("transfer");
    expect(form.props("preset")).toEqual({ toAccountId: "acc-card" });
    const transfer = form.findComponent(TransferForm);
    const selects = transfer.findAllComponents(NSelect);
    expect(selects[1].props("value")).toBeNull();
    expect(selects[2].props("value")).toBe("acc-card");
    const toValues = (selects[2].props("options") as Array<{ value: string }>).map((o) => o.value);
    expect(toValues).toContain("acc-1");
    expect(toValues).not.toContain("acc-usd");
  });

  it("提交成功：关窗且本页余额刷新", async () => {
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "record");
    await flushPromises();

    const form = wrapper.findComponent(TransactionForm);
    form
      .findComponent(ExpenseIncomeForm)
      .findAllComponents(NInput)[0]
      .vm.$emit("update:value", "12.5");
    await flushPromises();
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "create_transaction" ? Promise.resolve("txn-new") : base(cmd, args),
    );
    const before = balancesCalls();
    const submitBtn = form.findAllComponents(NButton).find((b) => b.text().includes("记支出"))!;
    await submitBtn.trigger("click");
    await flushPromises();

    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction").length,
    ).toBeGreaterThanOrEqual(1);
    expect(createModal(wrapper).props("show")).toBe(false);
    expect(balancesCalls()).toBe(before + 1);
  });

  it("提交失败：不关窗（走既有表单报错）", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    const wrapper = mountView();
    await flushPromises();
    await openMenuOnRow(wrapper, 0);
    fireProp(rowMenu(wrapper), "onSelect", "record");
    await flushPromises();

    const form = wrapper.findComponent(TransactionForm);
    form
      .findComponent(ExpenseIncomeForm)
      .findAllComponents(NInput)[0]
      .vm.$emit("update:value", "12.5");
    await flushPromises();
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "create_transaction" ? Promise.reject(new Error("写入失败")) : base(cmd, args),
    );
    const submitBtn = form.findAllComponents(NButton).find((b) => b.text().includes("记支出"))!;
    await submitBtn.trigger("click");
    await flushPromises();

    expect(createModal(wrapper).props("show")).toBe(true);
    expect(sink.error).toHaveBeenCalled();
  });

  it("移动档：菜单含「记一笔」且「⋯」按钮保持 48px 触控目标（#2535 基线不回退）", async () => {
    setFakeMedia({ width: 600 });
    const wrapper = mountView();
    await flushPromises();
    const moreBtn = wrapper.findAll('button[aria-label="更多操作"]')[0];
    const moreEl = moreBtn.element as HTMLElement;
    expect(moreEl.style.width).toBe("48px");
    expect(moreEl.style.height).toBe("48px");
    await moreBtn.trigger("click");
    await flushPromises();
    expect(rowMenu(wrapper).props("show")).toBe(true);
    const keys = (rowMenu(wrapper).props("options") as Array<{ key?: string }>).map((o) => o.key);
    expect(keys[0]).toBe("record");
  });
});
