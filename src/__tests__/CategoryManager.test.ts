import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NTree } from "naive-ui";
import { messageApi } from "@ledger/test-support/message-mock";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import CategoryManager from "@/categories/CategoryManager.vue";
import type { Category } from "@ledger/types";

const mockCategories: Category[] = [
  {
    id: "food",
    name: "餐饮",
    kind: "expense",
    parent_id: null,
    icon: "RestaurantOutline",
    sort_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "lunch",
    name: "午餐",
    kind: "expense",
    parent_id: "food",
    icon: "RestaurantOutline",
    sort_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "dinner",
    name: "晚餐",
    kind: "expense",
    parent_id: "food",
    icon: "RestaurantOutline",
    sort_order: 2,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "transport",
    name: "交通",
    kind: "expense",
    parent_id: null,
    icon: "BusOutline",
    sort_order: 2,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "salary",
    name: "工资",
    kind: "income",
    parent_id: null,
    icon: "WalletOutline",
    sort_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

const CATEGORY_SEAM_DEFAULTS = { reorder_categories: undefined };

const CATEGORY_SEAM_OVERRIDES = { list_categories: mockCategories };

describe("CategoryManager.vue", () => {
  beforeEach(async () => {
    await wireInvokeSeam({
      defaults: CATEGORY_SEAM_DEFAULTS,
      overrides: CATEGORY_SEAM_OVERRIDES,
      refreshReferenceStores: true,
    }).ready;
  });

  it("挂载并渲染分类列表（默认支出 Tab）", () => {
    const wrapper = mount(CategoryManager);
    expect(wrapper.text()).toContain("餐饮");
    expect(wrapper.text()).toContain("交通");
    expect(wrapper.text()).not.toContain("工资");
    expect(wrapper.text()).toContain("新增分类");
  });

  it("切换到收入 Tab 显示收入分类", async () => {
    const wrapper = mount(CategoryManager);
    const incomeTab = wrapper.findAll(".n-tabs-tab")[1];
    await incomeTab.trigger("click");
    expect(wrapper.text()).toContain("工资");
    expect(wrapper.text()).not.toContain("餐饮");
  });

  it("添加分类时校验空名称", async () => {
    mockInvoke.mockClear();
    const wrapper = mount(CategoryManager);
    const buttons = wrapper.findAll("button");
    const addBtn = buttons.filter((b) => b.text() === "添加");
    expect(addBtn.length).toBeGreaterThan(0);
    await addBtn[0].trigger("click");
    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_category");
    expect(calls).toHaveLength(0);
  });

  it("名称框回车提交新增分类（issue #2300）", async () => {
    mockInvoke.mockClear();
    const wrapper = mount(CategoryManager);
    const input = wrapper.find('input[placeholder="分类名称"]');
    await input.setValue("零食");
    input.element.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    const { flushPromises: fp } = await import("@vue/test-utils");
    await fp();
    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_category");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({ input: { name: "零食" } });
  });

  it("默认只展开一级：根节点可见、二级分类收起", () => {
    const wrapper = mount(CategoryManager);
    expect(wrapper.text()).toContain("餐饮");
    expect(wrapper.text()).toContain("交通");
    expect(wrapper.text()).not.toContain("午餐");
    expect(wrapper.text()).not.toContain("晚餐");
    const tree = wrapper.findComponent(NTree);
    expect(tree.props("defaultExpandAll")).toBeFalsy();
    expect(tree.props("pattern")).toBe("");
  });

  it("搜索命中二级分类：展开祖先链、其余折叠，拖拽仍可用", async () => {
    const wrapper = mount(CategoryManager);
    const search = wrapper.find('input[placeholder="搜索分类（名称/拼音）"]');
    expect(search.exists()).toBe(true);
    await search.setValue("晚餐");
    await flushPromises();
    expect(wrapper.text()).toContain("餐饮");
    expect(wrapper.text()).toContain("晚餐");
    expect(wrapper.text()).not.toContain("午餐");
    expect(wrapper.text()).not.toContain("交通");
    const tree = wrapper.findComponent(NTree);
    expect(tree.props("pattern")).toBe("晚餐");
    expect(tree.props("showIrrelevantNodes")).toBe(false);
    expect(tree.props("draggable")).toBe(true);
    wrapper.findAll(".n-tree-node").forEach((n) => {
      expect(n.attributes("draggable")).toBe("true");
    });
  });

  it("搜索支持拼音首字母：以「jt」定位「交通」根节点", async () => {
    const wrapper = mount(CategoryManager);
    await wrapper.find('input[placeholder="搜索分类（名称/拼音）"]').setValue("jt");
    await flushPromises();
    expect(wrapper.text()).toContain("交通");
    expect(wrapper.text()).not.toContain("餐饮");
  });

  it("清空搜索词：回到只见一级根节点的默认态", async () => {
    const wrapper = mount(CategoryManager);
    const search = wrapper.find('input[placeholder="搜索分类（名称/拼音）"]');
    await search.setValue("晚餐");
    await flushPromises();
    expect(wrapper.text()).toContain("晚餐");
    await search.setValue("");
    await flushPromises();
    expect(wrapper.text()).toContain("餐饮");
    expect(wrapper.text()).toContain("交通");
    expect(wrapper.text()).not.toContain("晚餐");
    expect(wrapper.find('[data-testid="category-tree-search-empty"]').exists()).toBe(false);
  });

  it("搜索无命中：显示空态提示且不残留任何分类节点", async () => {
    const wrapper = mount(CategoryManager);
    await wrapper.find('input[placeholder="搜索分类（名称/拼音）"]').setValue("不存在xyz");
    await flushPromises();
    expect(wrapper.find('[data-testid="category-tree-search-empty"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="category-tree-search-empty"]').text()).toContain(
      "未找到匹配的分类",
    );
    expect(wrapper.text()).not.toContain("餐饮");
    expect(wrapper.text()).not.toContain("交通");
  });

  it("删除按钮存在", () => {
    const wrapper = mount(CategoryManager);
    const buttons = wrapper.findAll("button");
    const deleteBtn = buttons.filter((b) => b.text() === "删除");
    expect(deleteBtn.length).toBeGreaterThan(0);
  });

  it("列表顶部拖拽 hint、图标名闭集示例可见（#2310）", () => {
    const wrapper = mount(CategoryManager);
    expect(wrapper.text()).toContain("同层分类排序");
    expect(wrapper.text()).toContain("不可跨层移动");
    expect(wrapper.text()).toContain("移动端不支持");
    expect(wrapper.text()).toContain("RestaurantOutline");
    expect(wrapper.text()).toContain("填错");
  });

  it("删除确认含后果句：历史交易仍显示名字（#2310，与商户删除对齐）", async () => {
    const wrapper = mount(CategoryManager);
    const deleteBtn = wrapper.findAll("button").find((b) => b.text() === "删除")!;
    await deleteBtn.trigger("click");
    const { flushPromises: fp } = await import("@vue/test-utils");
    await fp();
    expect(document.body.textContent).toContain("历史交易仍会显示它的名字");
  });

  it("树节点包含拖拽所需属性", () => {
    const wrapper = mount(CategoryManager);
    const nodes = wrapper.findAll(".n-tree-node");
    expect(nodes.length).toBeGreaterThan(0);
    nodes.forEach((n) => {
      expect(n.attributes("draggable")).toBe("true");
    });
  });

  it("移动档新增分类表单控件满宽（issue #2387）", () => {
    setFakeMedia({ width: 390, hover: "hover", pointer: "fine" });
    const wrapper = mount(CategoryManager);
    for (const placeholder of ["分类名称", "图标名"]) {
      const input = wrapper.find(`input[placeholder="${placeholder}"]`);
      expect(input.exists()).toBe(true);
      expect(input.element.closest(".n-input")?.getAttribute("style") ?? "").toContain(
        "width: 100%",
      );
    }
  });

  it("列表顶部提示同层排序与不可嵌套（#2305，与拖拽说明同处）", () => {
    const wrapper = mount(CategoryManager);
    const hint = wrapper.find('[data-testid="category-tree-sort-hint"]');
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("仅支持同层级排序、不可嵌套");
  });

  it("桌面拖到节点上试图嵌套：明确警告且不调用排序", async () => {
    const wrapper = mount(CategoryManager);
    const tree = wrapper.findComponent(NTree);
    const data = tree.props("data") as Array<{
      category: Category;
      children?: Array<{ category: Category }>;
    }>;
    const rootNode = data[0]!;
    const childNode = rootNode.children![0]!;
    tree.vm.$emit("drop", {
      node: rootNode,
      dragNode: childNode,
      dropPosition: "inside",
    });
    await flushPromises();
    expect(messageApi.warning).toHaveBeenCalledWith(expect.stringContaining("不可嵌套"));
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "reorder_categories")).toBe(false);
  });

  it("移动档以有上移/下移按钮替代拖拽：点下移调用同层重排；桌面无该按钮", async () => {
    setFakeMedia({ width: 400, hover: "hover", pointer: "fine" });
    const mobile = mount(CategoryManager);
    const downButtons = mobile.findAll("button").filter((b) => b.text() === "下移");
    expect(downButtons.length).toBeGreaterThan(0);
    await downButtons[0].trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "reorder_categories");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      items: [
        { id: "transport", sort_order: 0 },
        { id: "food", sort_order: 1 },
      ],
    });

    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const desktop = mount(CategoryManager);
    expect(desktop.findAll("button").some((b) => b.text() === "上移")).toBe(false);
    expect(desktop.findAll("button").some((b) => b.text() === "下移")).toBe(false);
  });

  it("移动档拖拽排序入口隐藏（issue #849 / ADR-0088 决策 10 桌面专属管理动作）：树节点不可拖拽；桌面档照常", () => {
    setFakeMedia({ width: 400, hover: "hover", pointer: "fine" });
    const mobile = mount(CategoryManager);
    const mobileNodes = mobile.findAll(".n-tree-node");
    expect(mobileNodes.length).toBeGreaterThan(0);
    mobileNodes.forEach((n) => {
      expect(n.attributes("draggable")).toBe("false");
    });

    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const desktop = mount(CategoryManager);
    const desktopNodes = desktop.findAll(".n-tree-node");
    expect(desktopNodes.length).toBeGreaterThan(0);
    desktopNodes.forEach((n) => {
      expect(n.attributes("draggable")).toBe("true");
    });
  });
});
