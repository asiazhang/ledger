import { describe, it, expect, vi, beforeEach } from "vitest";
import { assertMobileTierScrollX } from "@ledger/test-support/mobile-scroll-x";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NDataTable, NPopconfirm } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import { messageApi } from "@ledger/test-support/message-mock";
import { deferred } from "@ledger/test-support/deferred";
import { findButton } from "@ledger/test-support/dom";
import MerchantManager from "@/merchants/MerchantManager.vue";
import type { Merchant } from "@ledger/types";

const { pushMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
}));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const mockMerchants: Merchant[] = [
  {
    id: "mch-1",
    name: "京东",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "mch-2",
    name: "红旗连锁",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

let merchantDb: Merchant[] = mockMerchants;

let countDb: { merchant_id: string; transaction_count: number }[] = [];

const BASE_OVERRIDES = {
  list_merchants: () => merchantDb,
  list_merchant_transaction_counts: () => countDb,
};

function merchantCalls(cmd: string) {
  return mockInvoke.mock.calls.filter(([c]) => c === cmd);
}

describe("MerchantManager.vue（issue #189）", () => {
  beforeEach(async () => {
    merchantDb = mockMerchants;
    countDb = [];
    wireInvokeSeam({ overrides: BASE_OVERRIDES });
    const store = useReferenceStore();
    await store.refresh();
  });

  it("挂载并渲染商户列表", () => {
    const wrapper = mount(MerchantManager);
    expect(wrapper.text()).toContain("京东");
    expect(wrapper.text()).toContain("红旗连锁");
    expect(wrapper.text()).toContain("新增商户");
  });

  it("空名称不调用 create_merchant", async () => {
    const wrapper = mount(MerchantManager);
    const addBtn = findButton(wrapper, "添加", { exact: true })!;
    await addBtn.trigger("click");
    expect(merchantCalls("create_merchant")).toHaveLength(0);
    expect(messageApi.warning).toHaveBeenCalled();
  });

  it("添加商户：调用 create_merchant，重拉后列表出现新商户", async () => {
    wireInvokeSeam({
      overrides: {
        create_merchant: (args?: { input?: { name: string } }) => {
          merchantDb = [
            ...merchantDb,
            {
              id: "mch-new",
              name: args!.input!.name,
              updated_at: "2026-01-01T00:00:00Z",
              version: 1,
              device_id: "test",
              is_deleted: false,
            },
          ];
          return Promise.resolve("mch-new");
        },
        list_merchants: () => merchantDb,
      },
    });
    const wrapper = mount(MerchantManager);
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "商户名称")!;
    await nameInput.setValue("盒马");
    const addBtn = findButton(wrapper, "添加", { exact: true })!;
    await addBtn.trigger("click");
    await flushPromises();

    expect(merchantCalls("create_merchant")).toHaveLength(1);
    expect(merchantCalls("create_merchant")[0][1]).toEqual({ input: { name: "盒马" } });
    expect(messageApi.success).toHaveBeenCalled();
    expect(nameInput.element.value).toBe("");
    await useReferenceStore().refresh();
    expect(wrapper.text()).toContain("盒马");
  });

  it("名称框回车提交新增商户（issue #2300）", async () => {
    wireInvokeSeam({ overrides: { create_merchant: () => Promise.resolve("mch-new") } });
    const wrapper = mount(MerchantManager);
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "商户名称")!;
    await nameInput.setValue("盒马");
    nameInput.element.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await flushPromises();
    expect(merchantCalls("create_merchant")).toHaveLength(1);
    expect(merchantCalls("create_merchant")[0][1]).toEqual({ input: { name: "盒马" } });
  });

  it("重名创建失败：码化错误对象走 errorMessage 显示本地化文案（非 [object Object]），表单不清空", async () => {
    wireInvokeSeam({
      overrides: {
        create_merchant: () =>
          Promise.reject({
            kind: "Invalid",
            message: "商户已存在: 盒马",
            code: "merchant.already-exists",
            params: ["盒马"],
          }),
        list_merchants: () => merchantDb,
      },
    });
    const wrapper = mount(MerchantManager);
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "商户名称")!;
    await nameInput.setValue("盒马");
    const addBtn = findButton(wrapper, "添加", { exact: true })!;
    await addBtn.trigger("click");
    await flushPromises();

    expect(messageApi.error).toHaveBeenCalledWith("添加失败: 商户已存在: 盒马");
    expect(messageApi.error).not.toHaveBeenCalledWith(expect.stringContaining("[object Object]"));
    expect(nameInput.element.value).toBe("盒马");
  });

  it("删除失败：码化错误对象走 errorMessage 显示本地化文案（非 [object Object]）", async () => {
    wireInvokeSeam({
      overrides: {
        delete_merchant: () =>
          Promise.reject({
            kind: "Invalid",
            message: "商户不存在: 京东",
            code: "merchant.not-found",
            params: ["京东"],
          }),
      },
    });
    const wrapper = mount(MerchantManager);
    const deleteBtn = wrapper.findAll("button").find((b) => b.text() === "删除")!;
    await deleteBtn.trigger("click");
    await flushPromises();
    wrapper.findComponent(NPopconfirm).vm.$emit("positiveClick");
    await flushPromises();

    expect(messageApi.error).toHaveBeenCalledWith("删除失败: 商户不存在: 京东");
    expect(messageApi.error).not.toHaveBeenCalledWith(expect.stringContaining("[object Object]"));
  });

  it("新增防重入：快速双击/连按回车在途只发一次 create_merchant", async () => {
    const gate = deferred<string>();
    wireInvokeSeam({ overrides: { create_merchant: () => gate.promise } });
    const wrapper = mount(MerchantManager);
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "商户名称")!;
    await nameInput.setValue("盒马");
    const addBtn = findButton(wrapper, "添加", { exact: true })!;
    const first = addBtn.trigger("click");
    const second = addBtn.trigger("click");
    nameInput.element.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    gate.resolve("mch-new");
    await Promise.all([first, second]);
    await flushPromises();
    expect(merchantCalls("create_merchant")).toHaveLength(1);
  });

  it("删除防重入：确认在途重复 positiveClick 只发一次 delete_merchant", async () => {
    const gate = deferred<null>();
    wireInvokeSeam({ overrides: { delete_merchant: () => gate.promise } });
    const wrapper = mount(MerchantManager);
    const deleteBtn = wrapper.findAll("button").find((b) => b.text() === "删除")!;
    await deleteBtn.trigger("click");
    await flushPromises();
    const popconfirm = wrapper.findComponent(NPopconfirm);
    popconfirm.vm.$emit("positiveClick");
    popconfirm.vm.$emit("positiveClick");
    gate.resolve(null);
    await flushPromises();
    expect(merchantCalls("delete_merchant")).toHaveLength(1);
  });

  it("每行有编辑与删除入口", () => {
    const wrapper = mount(MerchantManager);
    const editBtns = wrapper.findAll("button").filter((b) => b.text() === "编辑");
    const deleteBtns = wrapper.findAll("button").filter((b) => b.text() === "删除");
    expect(editBtns.length).toBe(2);
    expect(deleteBtns.length).toBe(2);
  });
});

describe("MerchantManager.vue 关联交易条数列（issue #445，毛笔数口径）", () => {
  beforeEach(async () => {
    merchantDb = mockMerchants;
    countDb = [];
    wireInvokeSeam({ overrides: BASE_OVERRIDES });
    const store = useReferenceStore();
    await store.refresh();
  });

  function rowTexts(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("tbody tr").map((r) => r.text());
  }

  it("每行显示关联交易条数；计数缺失的无引用商户显示 0", async () => {
    countDb = [{ merchant_id: "mch-1", transaction_count: 2 }];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    const rows = rowTexts(wrapper);
    expect(rows[0]).toContain("京东");
    expect(rows[0]).toContain("2");
    expect(rows[1]).toContain("红旗连锁");
    expect(rows[1]).toContain("0");
  });

  it("「仅看 0 笔」只保留计数为 0 的商户，取消后恢复（#2325）", async () => {
    countDb = [{ merchant_id: "mch-1", transaction_count: 2 }];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    expect(rowTexts(wrapper)).toHaveLength(2);

    const toggle = wrapper.findAll(".n-checkbox").find((c) => c.text() === "仅看 0 笔")!;
    expect(toggle.exists()).toBe(true);
    await toggle.trigger("click");
    await flushPromises();
    const filtered = rowTexts(wrapper);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]).toContain("红旗连锁");

    await toggle.trigger("click");
    await flushPromises();
    expect(rowTexts(wrapper)).toHaveLength(2);
  });

  it("条数列展示走数字分组口径（数量列与金额列同一核心助手）", async () => {
    countDb = [{ merchant_id: "mch-1", transaction_count: 12345 }];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    expect(rowTexts(wrapper)[0]).toContain("1,2345");
  });

  it("点击条数列表头可按条数排序（升/降序往返，不影响名称列自然序初始态）", async () => {
    countDb = [
      { merchant_id: "mch-1", transaction_count: 1 },
      { merchant_id: "mch-2", transaction_count: 5 },
    ];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    expect(rowTexts(wrapper)[0]).toContain("京东");

    const sorter = wrapper.find("th.n-data-table-th--sortable");
    expect(sorter.exists()).toBe(true);
    await sorter.trigger("click");
    await flushPromises();
    expect(rowTexts(wrapper)[0]).toContain("红旗连锁");

    await sorter.trigger("click");
    await flushPromises();
    expect(rowTexts(wrapper)[0]).toContain("京东");
  });

  it("参考数据重拉后条数随之更新（既有失效机制，经 store version 伴随重拉计数）", async () => {
    countDb = [{ merchant_id: "mch-1", transaction_count: 2 }];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    expect(rowTexts(wrapper)[0]).toContain("2");

    const callsBefore = merchantCalls("list_merchant_transaction_counts").length;
    countDb = [{ merchant_id: "mch-1", transaction_count: 3 }];
    await useReferenceStore().refresh();
    await flushPromises();
    expect(rowTexts(wrapper)[0]).toContain("3");
    expect(merchantCalls("list_merchant_transaction_counts").length).toBeGreaterThan(callsBefore);
  });
});

describe("MerchantManager.vue 条数下钻（issue #446）", () => {
  beforeEach(async () => {
    merchantDb = mockMerchants;
    countDb = [];
    wireInvokeSeam({ overrides: BASE_OVERRIDES });
    pushMock.mockReset();
    const store = useReferenceStore();
    await store.refresh();
  });

  function countButtons(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAll("tbody tr")
      .map((r) => r.findAll("button").find((b) => b.attributes("title") === "查看该商户的交易"));
  }

  it("条数渲染为可点击按钮并带 title 提示（与 MerchantLink 同一口径）", async () => {
    countDb = [{ merchant_id: "mch-1", transaction_count: 2 }];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    const btn = countButtons(wrapper)[0]!;
    expect(btn.exists()).toBe(true);
    expect(btn.text()).toBe("2");
  });

  it("点击条数跳转交易列表，URL 携带该商户过滤参数（既有 URL 下钻机制）", async () => {
    countDb = [
      { merchant_id: "mch-1", transaction_count: 2 },
      { merchant_id: "mch-2", transaction_count: 5 },
    ];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    const btns = countButtons(wrapper);

    await btns[0]!.trigger("click");
    expect(pushMock).toHaveBeenCalledTimes(1);
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions", query: { merchant: "mch-1" } });

    await btns[1]!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions", query: { merchant: "mch-2" } });
  });

  it("条数为 0 同样可下钻（跳转不按条数/商户状态设门；空列表行为归 TransactionFilter 既有测试）", async () => {
    countDb = [];
    const wrapper = mount(MerchantManager);
    await flushPromises();
    const btns = countButtons(wrapper);
    expect(btns).toHaveLength(2);
    expect(btns.every((b) => b!.exists())).toBe(true);

    await btns[1]!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions", query: { merchant: "mch-2" } });
  });
});

describe("MerchantManager.vue 拼音模糊搜索（issue #447，统一模糊搜索语义 ADR-0027）", () => {
  const searchMerchants: Merchant[] = ["京东", "盒马", "万科物业", "红旗连锁", "盒马鲜生"].map(
    (name, i) => ({
      id: `mch-s-${i}`,
      name,
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    }),
  );

  beforeEach(async () => {
    merchantDb = searchMerchants;
    countDb = [];
    wireInvokeSeam({ overrides: BASE_OVERRIDES });
    const store = useReferenceStore();
    await store.refresh();
  });

  function searchInput(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "搜索商户（名称/拼音）")!;
  }

  function rowNames(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("tbody tr").map((r) => r.text());
  }

  it("汉字关键字过滤：未命中项隐藏、命中项保留", async () => {
    const wrapper = mount(MerchantManager);
    await searchInput(wrapper).setValue("物业");
    const rows = rowNames(wrapper);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("万科物业");
  });

  it("拼音首字母入口：子序列命中（wy → 万科物业），不误命中其他商户", async () => {
    const wrapper = mount(MerchantManager);
    await searchInput(wrapper).setValue("wy");
    const rows = rowNames(wrapper);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("万科物业");

    await searchInput(wrapper).setValue("jd");
    expect(rowNames(wrapper)).toHaveLength(1);
    expect(rowNames(wrapper)[0]).toContain("京东");
  });

  it("只过滤不重排：命中项保持列表原有相对顺序（汉字与拼音双路径）", async () => {
    const wrapper = mount(MerchantManager);
    await searchInput(wrapper).setValue("盒马");
    let rows = rowNames(wrapper);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("盒马");
    expect(rows[1]).toContain("盒马鲜生");

    await searchInput(wrapper).setValue("hm");
    rows = rowNames(wrapper);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("盒马");
    expect(rows[1]).toContain("盒马鲜生");
  });

  it("清空搜索词恢复完整列表", async () => {
    const wrapper = mount(MerchantManager);
    await searchInput(wrapper).setValue("物业");
    expect(rowNames(wrapper)).toHaveLength(1);
    await searchInput(wrapper).setValue("");
    expect(rowNames(wrapper)).toHaveLength(5);
    expect(wrapper.text()).toContain("京东");
    expect(wrapper.text()).toContain("盒马鲜生");
  });
});

describe("MerchantManager.vue 显示已删切换（issue #447）", () => {
  const deletedMerchant: Merchant = {
    id: "mch-del",
    name: "永辉超市",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: true,
  };

  beforeEach(async () => {
    merchantDb = [...mockMerchants, deletedMerchant];
    countDb = [];
    wireInvokeSeam({ overrides: BASE_OVERRIDES });
    pushMock.mockReset();
    const store = useReferenceStore();
    await store.refresh();
  });

  function showDeletedToggle(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-checkbox").find((c) => c.text() === "显示已删")!;
  }

  function rowTexts(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("tbody tr").map((r) => r.text());
  }

  function editButtons(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("button").filter((b) => b.text() === "编辑");
  }

  function deleteButtons(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("button").filter((b) => b.text() === "删除");
  }

  it("默认列表不含已软删商户", () => {
    const wrapper = mount(MerchantManager);
    expect(wrapper.text()).not.toContain("永辉超市");
    expect(rowTexts(wrapper)).toHaveLength(2);
  });

  it("切换「显示已删」后已删商户以行展示", async () => {
    const wrapper = mount(MerchantManager);
    await showDeletedToggle(wrapper).trigger("click");
    expect(wrapper.text()).toContain("永辉超市");
    expect(rowTexts(wrapper)).toHaveLength(3);
  });

  it("已删行只读：无编辑/删除操作（在用行操作不受影响）", async () => {
    const wrapper = mount(MerchantManager);
    await showDeletedToggle(wrapper).trigger("click");
    expect(editButtons(wrapper)).toHaveLength(2);
    expect(deleteButtons(wrapper)).toHaveLength(2);
    const deletedRowEl = wrapper.findAll("tbody tr").find((r) => r.text().includes("永辉超市"))!;
    expect(deletedRowEl.findAll("button").filter((b) => b.text() === "编辑")).toHaveLength(0);
    expect(deletedRowEl.findAll("button").filter((b) => b.text() === "删除")).toHaveLength(0);
  });

  it("已删行带删除标记（与在用行可区分）", async () => {
    const wrapper = mount(MerchantManager);
    await showDeletedToggle(wrapper).trigger("click");
    const deletedRow = rowTexts(wrapper).find((r) => r.includes("永辉超市"))!;
    expect(deletedRow).toContain("已删除");
  });

  it("已删行条数照常显示且可下钻（软删商户条数后端照常计数）", async () => {
    countDb = [{ merchant_id: "mch-del", transaction_count: 7 }];
    const wrapper = mount(MerchantManager);
    await showDeletedToggle(wrapper).trigger("click");
    const deletedRow = wrapper.findAll("tbody tr").find((r) => r.text().includes("永辉超市"))!;
    const countBtn = deletedRow
      .findAll("button")
      .find((b) => b.attributes("title") === "查看该商户的交易")!;
    expect(countBtn.text()).toBe("7");

    await countBtn.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: { merchant: "mch-del" },
    });
  });

  it("搜索与显示已删叠加：搜索词对已删行同样过滤", async () => {
    const wrapper = mount(MerchantManager);
    await showDeletedToggle(wrapper).trigger("click");
    const search = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "搜索商户（名称/拼音）")!;
    await search.setValue("永辉");
    const rows = rowTexts(wrapper);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("永辉超市");
  });
});

describe("MerchantManager.vue 前端分页（issue #457）", () => {
  function makeMerchants(n: number): Merchant[] {
    return Array.from({ length: n }, (_, i) => ({
      id: `mch-p-${i}`,
      name: `商户${String(i).padStart(3, "0")}`,
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    }));
  }

  const deletedExtra: Merchant = {
    id: "mch-p-del",
    name: "永辉超市",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: true,
  };

  beforeEach(async () => {
    merchantDb = makeMerchants(56);
    countDb = [];
    wireInvokeSeam({ overrides: BASE_OVERRIDES });
    pushMock.mockReset();
    const store = useReferenceStore();
    await store.refresh();
  });

  function paginationProps(wrapper: ReturnType<typeof mount>) {
    return wrapper.findComponent(NDataTable).props("pagination") as {
      page: number;
      pageSize: number;
      pageSizes: number[];
      onChange: (page: number) => void;
      onUpdatePageSize: (size: number) => void;
    };
  }

  function rowTexts(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("tbody tr").map((r) => r.text());
  }

  async function gotoPage(wrapper: ReturnType<typeof mount>, n: number) {
    const item = wrapper.findAll(".n-pagination-item").find((el) => el.text() === String(n));
    expect(item).toBeTruthy();
    await item!.trigger("click");
    await flushPromises();
  }

  function searchInput(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "搜索商户（名称/拼音）")!;
  }

  function showDeletedToggle(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-checkbox").find((c) => c.text() === "显示已删")!;
  }

  async function deleteRow(wrapper: ReturnType<typeof mount>, rowIndex: number) {
    const row = wrapper.findAll("tbody tr")[rowIndex]!;
    const deleteBtn = findButton(row, "删除", { exact: true })!;
    await deleteBtn.trigger("click");
    await flushPromises();
    wrapper.findComponent(NPopconfirm).vm.$emit("positiveClick");
    await flushPromises();
    await useReferenceStore().refresh();
    await flushPromises();
  }

  function mockDeleteMerchant(id: string) {
    wireInvokeSeam({
      overrides: {
        delete_merchant: () => {
          merchantDb = merchantDb.map((m) => (m.id === id ? { ...m, is_deleted: true } : m));
          return Promise.resolve(null);
        },
        list_merchants: () => merchantDb,
        list_merchant_transaction_counts: () => countDb,
      },
    });
  }

  it("默认每页 50 条，分页条显示过滤后总数", () => {
    const wrapper = mount(MerchantManager);
    expect(rowTexts(wrapper)).toHaveLength(50);
    expect(wrapper.text()).toContain("共 56 条");
    expect(paginationProps(wrapper).pageSize).toBe(50);
    expect(paginationProps(wrapper).page).toBe(1);
  });

  it("页大小档位为 10/20/50/100", () => {
    const wrapper = mount(MerchantManager);
    expect(paginationProps(wrapper).pageSizes).toEqual([10, 20, 50, 100]);
  });

  it("翻页：第 2 页展示剩余 6 条", async () => {
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    expect(paginationProps(wrapper).page).toBe(2);
    const rows = rowTexts(wrapper);
    expect(rows).toHaveLength(6);
    expect(rows[0]).toContain("商户050");
  });

  it("切换页大小生效，且回到第一页", async () => {
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    paginationProps(wrapper).onUpdatePageSize(20);
    await flushPromises();
    expect(paginationProps(wrapper).page).toBe(1);
    expect(rowTexts(wrapper)).toHaveLength(20);

    paginationProps(wrapper).onUpdatePageSize(100);
    await flushPromises();
    expect(rowTexts(wrapper)).toHaveLength(56);
  });

  it("分页条总数随搜索过滤（过滤后总数而非全库条数）", async () => {
    const wrapper = mount(MerchantManager);
    await searchInput(wrapper).setValue("055");
    await flushPromises();
    expect(wrapper.text()).toContain("共 1 条");
    expect(rowTexts(wrapper)).toHaveLength(1);
  });

  it("搜索输入归零页码：第 2 页输入搜索词回第一页", async () => {
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    expect(rowTexts(wrapper)).toHaveLength(6);

    await searchInput(wrapper).setValue("055");
    await flushPromises();
    expect(paginationProps(wrapper).page).toBe(1);
    expect(rowTexts(wrapper)).toHaveLength(1);
  });

  it("清空搜索归零页码：第 2 页清空回第一页完整列表", async () => {
    const wrapper = mount(MerchantManager);
    await searchInput(wrapper).setValue("商户");
    await flushPromises();
    await gotoPage(wrapper, 2);
    expect(rowTexts(wrapper)).toHaveLength(6);

    await searchInput(wrapper).setValue("");
    await flushPromises();
    expect(paginationProps(wrapper).page).toBe(1);
    expect(rowTexts(wrapper)).toHaveLength(50);
    expect(wrapper.text()).toContain("共 56 条");
  });

  it("切换「显示已删」归零页码", async () => {
    merchantDb = [...makeMerchants(56), deletedExtra];
    await useReferenceStore().refresh();
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    expect(rowTexts(wrapper)).toHaveLength(6);

    await showDeletedToggle(wrapper).trigger("click");
    await flushPromises();
    expect(paginationProps(wrapper).page).toBe(1);
    expect(rowTexts(wrapper)).toHaveLength(50);
  });

  it("切换排序归零页码", async () => {
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    expect(rowTexts(wrapper)).toHaveLength(6);

    await wrapper.find("th.n-data-table-th--sortable").trigger("click");
    await flushPromises();
    expect(paginationProps(wrapper).page).toBe(1);
    expect(rowTexts(wrapper)).toHaveLength(50);
  });

  it("删除当前页最后一条 → 页码回退一页，不回第一页（ADR-0045 先例）", async () => {
    merchantDb = makeMerchants(51);
    await useReferenceStore().refresh();
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    expect(rowTexts(wrapper)).toHaveLength(1);

    mockDeleteMerchant("mch-p-50");
    await deleteRow(wrapper, 0);

    expect(paginationProps(wrapper).page).toBe(1);
    expect(rowTexts(wrapper)).toHaveLength(50);
    expect(wrapper.text()).not.toContain("商户050");
  });

  it("删除的行不是当前页最后一条 → 保持当前页", async () => {
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    expect(rowTexts(wrapper)).toHaveLength(6);

    mockDeleteMerchant("mch-p-50");
    await deleteRow(wrapper, 0);

    expect(paginationProps(wrapper).page).toBe(2);
    expect(rowTexts(wrapper)).toHaveLength(5);
  });

  it("「显示已删」开启时删除行不离开展示集合 → 页码不回退", async () => {
    merchantDb = [...makeMerchants(51), deletedExtra];
    await useReferenceStore().refresh();
    const wrapper = mount(MerchantManager);
    await showDeletedToggle(wrapper).trigger("click");
    await flushPromises();
    await gotoPage(wrapper, 2);
    expect(rowTexts(wrapper)).toHaveLength(2);

    mockDeleteMerchant("mch-p-50");
    await deleteRow(wrapper, 0);

    expect(paginationProps(wrapper).page).toBe(2);
    expect(rowTexts(wrapper)).toHaveLength(2);
  });

  it("页码与页大小不持久化：重挂（页签切走再切回）回第一页、默认 50", async () => {
    const wrapper = mount(MerchantManager);
    await gotoPage(wrapper, 2);
    expect(paginationProps(wrapper).page).toBe(2);
    wrapper.unmount();

    const remounted = mount(MerchantManager);
    expect(paginationProps(remounted).page).toBe(1);
    expect(paginationProps(remounted).pageSize).toBe(50);
    expect(rowTexts(remounted)).toHaveLength(50);
  });
});

describe("MerchantManager 移动档横向滚动下限（issue #849 / ADR-0088 决策 11 票⑨）", () => {
  it("窄屏表格挂 scroll-x = 固定列宽总和（横向滚动吸收窄屏）；桌面档不挂零变化", async () => {
    await assertMobileTierScrollX(() => mount(MerchantManager));
  });
});
