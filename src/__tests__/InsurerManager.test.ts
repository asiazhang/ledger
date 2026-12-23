import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { DOMWrapper, mount, flushPromises } from "@vue/test-utils";
import { NPopconfirm } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import { messageApi } from "@ledger/test-support/message-mock";
import { findBodyButton, findButton } from "@ledger/test-support/dom";
import InsurerManager from "@/policy/InsurerManager.vue";
import InsurerEditModal from "@/policy/InsurerEditModal.vue";
import type { Insurer } from "@ledger/types";
import { makePolicy } from "./factories";

const mockInsurers: Insurer[] = [
  {
    id: "ins-1",
    name: "平安人寿",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "ins-2",
    name: "人保财险",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

let insurerDb: Insurer[] = mockInsurers;

function insurerCalls(cmd: string) {
  return mockInvoke.mock.calls.filter(([c]) => c === cmd);
}

beforeEach(async () => {
  insurerDb = mockInsurers;
  wireInvokeSeam({ overrides: { list_insurers: () => insurerDb } });
  const store = useReferenceStore();
  await store.refresh();
});

function findBodyInputByPlaceholder(placeholder: string): DOMWrapper<HTMLInputElement> {
  const el = document.body.querySelector(`input[placeholder="${placeholder}"]`);
  expect(el, `input[placeholder=${placeholder}] 应存在`).not.toBeNull();
  return new DOMWrapper(el as HTMLInputElement);
}

function rowTexts(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll("tbody tr").map((r) => r.text());
}

describe("InsurerManager.vue 管理（issue #714 / ADR-0082 决策 3）", () => {
  it("挂载并渲染保司列表（后端名称序）", () => {
    const wrapper = mount(InsurerManager);
    const rows = rowTexts(wrapper);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("平安人寿");
    expect(rows[1]).toContain("人保财险");
    expect(wrapper.text()).toContain("新增保险公司");
  });

  it("空名称不调用 create_insurer", async () => {
    const wrapper = mount(InsurerManager);
    const addBtn = findButton(wrapper, "添加", { exact: true })!;
    await addBtn.trigger("click");
    expect(insurerCalls("create_insurer")).toHaveLength(0);
    expect(messageApi.warning).toHaveBeenCalled();
  });

  it("添加保司：调用 create_insurer，重拉后列表出现新保司、表单清空", async () => {
    wireInvokeSeam({
      overrides: {
        create_insurer: (args?: { input?: { name: string } }) => {
          insurerDb = [
            ...insurerDb,
            {
              id: "ins-new",
              name: args!.input!.name,
              updated_at: "2026-01-01T00:00:00Z",
              version: 1,
              device_id: "test",
              is_deleted: false,
            },
          ];
          return Promise.resolve("ins-new");
        },
        list_insurers: () => insurerDb,
      },
    });
    const wrapper = mount(InsurerManager);
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "保险公司名称")!;
    await nameInput.setValue("泰康人寿");
    const addBtn = findButton(wrapper, "添加", { exact: true })!;
    await addBtn.trigger("click");
    await flushPromises();

    expect(insurerCalls("create_insurer")).toHaveLength(1);
    expect(insurerCalls("create_insurer")[0][1]).toEqual({ input: { name: "泰康人寿" } });
    expect(messageApi.success).toHaveBeenCalled();
    expect(nameInput.element.value).toBe("");
    await useReferenceStore().refresh();
    expect(wrapper.text()).toContain("泰康人寿");
  });

  it("名称框回车提交新增保司（issue #2300）", async () => {
    wireInvokeSeam({ overrides: { create_insurer: () => Promise.resolve("ins-new") } });
    const wrapper = mount(InsurerManager);
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "保险公司名称")!;
    await nameInput.setValue("泰康人寿");
    nameInput.element.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await flushPromises();
    expect(insurerCalls("create_insurer")).toHaveLength(1);
    expect(insurerCalls("create_insurer")[0][1]).toEqual({ input: { name: "泰康人寿" } });
  });

  it("重名创建失败：显示可理解的错误提示，表单不清空", async () => {
    wireInvokeSeam({
      overrides: {
        create_insurer: () => Promise.reject(new Error("参数错误: 保司已存在: 泰康人寿")),
        list_insurers: () => insurerDb,
      },
    });
    const wrapper = mount(InsurerManager);
    const nameInput = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "保险公司名称")!;
    await nameInput.setValue("泰康人寿");
    const addBtn = findButton(wrapper, "添加", { exact: true })!;
    await addBtn.trigger("click");
    await flushPromises();

    expect(messageApi.error).toHaveBeenCalledWith("添加失败: 参数错误: 保司已存在: 泰康人寿");
    expect(nameInput.element.value).toBe("泰康人寿");
  });

  it("改名：编辑弹窗回填，保存调用 update_insurer，重拉后即时显示新名并关窗", async () => {
    const wrapper = mount(InsurerManager);
    const firstRow = wrapper.findAll("tbody tr")[0]!;
    await findButton(firstRow, "编辑", { exact: true })!.trigger("click");
    await flushPromises();

    const nameInput = findBodyInputByPlaceholder("保险公司名称");
    expect(nameInput.element.value).toBe("平安人寿");

    wireInvokeSeam({
      overrides: {
        update_insurer: (args?: { id?: string; input?: { name?: string } }) => {
          insurerDb = insurerDb.map((i) =>
            i.id === args!.id ? { ...i, name: args!.input!.name! } : i,
          );
          return Promise.resolve(undefined);
        },
        list_insurers: () => insurerDb,
      },
    });
    await nameInput.setValue("平安人寿股份");
    const saveBtn = findBodyButton("保存", { exact: true })!;
    await saveBtn.trigger("click");
    await flushPromises();

    expect(insurerCalls("update_insurer")).toHaveLength(1);
    expect(insurerCalls("update_insurer")[0][1]).toEqual({
      id: "ins-1",
      input: { name: "平安人寿股份" },
    });
    await useReferenceStore().refresh();
    expect(wrapper.text()).toContain("平安人寿股份");
    expect(wrapper.findComponent(InsurerEditModal).emitted("update:show")?.at(-1)).toEqual([false]);
  });

  it("改名重名失败：错误提示、弹窗不关、内容不丢", async () => {
    const wrapper = mount(InsurerManager);
    await findButton(wrapper.findAll("tbody tr")[0]!, "编辑", { exact: true })!.trigger("click");
    await flushPromises();

    wireInvokeSeam({
      overrides: {
        update_insurer: () => Promise.reject(new Error("参数错误: 保司已存在: 人保财险")),
      },
    });
    const nameInput = findBodyInputByPlaceholder("保险公司名称");
    await nameInput.setValue("人保财险");
    const saveBtn = findBodyButton("保存", { exact: true })!;
    await saveBtn.trigger("click");
    await flushPromises();

    expect(messageApi.error).toHaveBeenCalledWith("更新失败: 参数错误: 保司已存在: 人保财险");
    expect(wrapper.findComponent(InsurerEditModal).emitted("update:show")).toBeUndefined();
    expect(nameInput.element.value).toBe("人保财险");
  });

  it("软删：走行内确认弹层调用 delete_insurer，重拉后默认列表不含", async () => {
    const wrapper = mount(InsurerManager);
    const row = wrapper.findAll("tbody tr")[0]!;
    await findButton(row, "删除", { exact: true })!.trigger("click");
    await flushPromises();
    wrapper.findComponent(NPopconfirm).vm.$emit("positiveClick");
    await flushPromises();

    expect(insurerCalls("delete_insurer")).toHaveLength(1);
    expect(insurerCalls("delete_insurer")[0][1]).toEqual({ id: "ins-1" });

    insurerDb = insurerDb.map((i) => (i.id === "ins-1" ? { ...i, is_deleted: true } : i));
    await useReferenceStore().refresh();
    expect(rowTexts(wrapper)).toHaveLength(1);
    expect(wrapper.text()).toContain("人保财险");
  });
});

describe("InsurerManager.vue 拼音模糊搜索（issue #714，统一模糊搜索语义 ADR-0027）", () => {
  const searchInsurers: Insurer[] = [
    "平安人寿",
    "平安财险",
    "中国人寿",
    "泰康人寿",
    "众安保险",
  ].map((name, i) => ({
    id: `ins-s-${i}`,
    name,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  }));

  beforeEach(async () => {
    insurerDb = searchInsurers;
    const store = useReferenceStore();
    await store.refresh();
  });

  function searchInput(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "搜索保险公司（名称/拼音）")!;
  }

  it("汉字关键字过滤：未命中项隐藏、命中项保留", async () => {
    const wrapper = mount(InsurerManager);
    await searchInput(wrapper).setValue("泰康");
    const rows = rowTexts(wrapper);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("泰康人寿");
  });

  it("拼音首字母入口：子序列命中（rs → 三家人寿按原序全中），不误命中无关节点", async () => {
    const wrapper = mount(InsurerManager);
    await searchInput(wrapper).setValue("rs");
    const rows = rowTexts(wrapper);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("平安人寿");
    expect(rows[1]).toContain("中国人寿");
    expect(rows[2]).toContain("泰康人寿");

    await searchInput(wrapper).setValue("tk");
    expect(rowTexts(wrapper)).toHaveLength(1);
    expect(rowTexts(wrapper)[0]).toContain("泰康人寿");

    await searchInput(wrapper).setValue("zabx");
    expect(rowTexts(wrapper)).toHaveLength(1);
    expect(rowTexts(wrapper)[0]).toContain("众安保险");
  });

  it("只过滤不重排：命中项保持列表原有相对顺序（汉字与拼音双路径）", async () => {
    const wrapper = mount(InsurerManager);
    await searchInput(wrapper).setValue("平安");
    let rows = rowTexts(wrapper);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("平安人寿");
    expect(rows[1]).toContain("平安财险");

    await searchInput(wrapper).setValue("pa");
    rows = rowTexts(wrapper);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("平安人寿");
    expect(rows[1]).toContain("平安财险");
  });

  it("清空搜索词恢复完整列表", async () => {
    const wrapper = mount(InsurerManager);
    await searchInput(wrapper).setValue("平安");
    expect(rowTexts(wrapper)).toHaveLength(2);
    await searchInput(wrapper).setValue("");
    expect(rowTexts(wrapper)).toHaveLength(5);
    expect(wrapper.text()).toContain("中国人寿");
    expect(wrapper.text()).toContain("众安保险");
  });
});

describe("InsurerManager.vue 显示已删切换（issue #714）", () => {
  const deletedInsurer: Insurer = {
    id: "ins-del",
    name: "已裁撤保司",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: true,
  };

  beforeEach(async () => {
    insurerDb = [...mockInsurers, deletedInsurer];
    const store = useReferenceStore();
    await store.refresh();
  });

  function showDeletedToggle(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll(".n-checkbox").find((c) => c.text() === "显示已删")!;
  }

  it("默认列表不含已软删保司", () => {
    const wrapper = mount(InsurerManager);
    expect(wrapper.text()).not.toContain("已裁撤保司");
    expect(rowTexts(wrapper)).toHaveLength(2);
  });

  it("切换「显示已删」后已删保司以行展示，条数照常计入列表", async () => {
    const wrapper = mount(InsurerManager);
    await showDeletedToggle(wrapper).trigger("click");
    expect(wrapper.text()).toContain("已裁撤保司");
    expect(rowTexts(wrapper)).toHaveLength(3);
  });

  it("已删行只读：无编辑/删除操作（在用行操作不受影响）", async () => {
    const wrapper = mount(InsurerManager);
    await showDeletedToggle(wrapper).trigger("click");
    expect(wrapper.findAll("button").filter((b) => b.text() === "编辑")).toHaveLength(2);
    expect(wrapper.findAll("button").filter((b) => b.text() === "删除")).toHaveLength(2);
    const deletedRowEl = wrapper.findAll("tbody tr").find((r) => r.text().includes("已裁撤保司"))!;
    expect(deletedRowEl.findAll("button").filter((b) => b.text() === "编辑")).toHaveLength(0);
    expect(deletedRowEl.findAll("button").filter((b) => b.text() === "删除")).toHaveLength(0);
  });

  it("已删行带删除标记（与在用行可区分）", async () => {
    const wrapper = mount(InsurerManager);
    await showDeletedToggle(wrapper).trigger("click");
    const deletedRow = rowTexts(wrapper).find((r) => r.includes("已裁撤保司"))!;
    expect(deletedRow).toContain("已删除");
  });

  it("搜索与显示已删叠加：搜索词对已删行同样过滤", async () => {
    const wrapper = mount(InsurerManager);
    await showDeletedToggle(wrapper).trigger("click");
    const search = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "搜索保险公司（名称/拼音）")!;
    await search.setValue("已裁撤");
    const rows = rowTexts(wrapper);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("已裁撤保司");
  });
});

describe("InsurerManager 第3批：保单计数/分页/空搜索/改名提示（#17/#20）", () => {
  it("关联保单计数列按 insurer_id 聚合展示", async () => {
    wireInvokeSeam({
      overrides: {
        list_insurers: () => insurerDb,
        list_policies: [
          makePolicy({ id: "po-1", insurer_id: "ins-1" }),
          makePolicy({ id: "po-2", insurer_id: "ins-1" }),
          makePolicy({ id: "po-3", insurer_id: "ins-2" }),
        ],
        list_policy_stats: [],
      },
    });
    const wrapper = mount(InsurerManager);
    await flushPromises();
    const rows = wrapper.findAll("tbody tr");
    const cellsOf = (row: (typeof rows)[number]) => row.findAll("td").map((td) => td.text());
    expect(cellsOf(rows[0]!)).toContain("2");
    expect(cellsOf(rows[1]!)).toContain("1");
  });

  it("分页：超过页大小时仅渲染一页并显示分页器", async () => {
    insurerDb = Array.from({ length: 12 }, (_, i) => ({
      id: `ins-p-${i}`,
      name: `保司${i}`,
      updated_at: "",
      version: 1,
      device_id: "test",
      is_deleted: false,
    }));
    wireInvokeSeam({ overrides: { list_insurers: () => insurerDb } });
    await useReferenceStore().refresh();
    const wrapper = mount(InsurerManager);
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(10);
    expect(wrapper.find(".n-pagination").exists()).toBe(true);
  });

  it("无匹配搜索显示空搜索引导（#20）", async () => {
    const wrapper = mount(InsurerManager);
    await flushPromises();
    const search = wrapper
      .findAll("input")
      .find((i) => i.attributes("placeholder") === "搜索保险公司（名称/拼音）")!;
    await search.setValue("不存在的保司xyz");
    await flushPromises();
    const guide = wrapper.find('[data-testid="insurer-empty-search-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.text()).toContain("不存在的保司xyz");
  });

  it("编辑弹窗含改名影响范围提示（#20）", async () => {
    const wrapper = mount(InsurerManager);
    await flushPromises();
    await findButton(wrapper.findAll("tbody tr")[0]!, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("改名只改本条名称");
  });
});
