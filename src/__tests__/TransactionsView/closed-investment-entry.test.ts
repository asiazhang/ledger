import { mountView, makeTxn, setTxnDb } from "./common";
import { describe, it, expect } from "vitest";
import { NSelect } from "naive-ui";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { availableCreateKinds, isCreateKindAvailable } from "@ledger/utils/create-entry-kinds";

function setInvestmentsClosed(closed: boolean) {
  useFeatureToggleStore().setFeatureClosed("investments", closed);
}

describe("创建闭集判定源（ADR-0135 决策 5 / issue #1782）", () => {
  it("可用类型恒为三通用 kind：expense/income/transfer（不随投资功能开关变化）", () => {
    expect(availableCreateKinds()).toEqual(["expense", "income", "transfer"]);
    setInvestmentsClosed(true);
    expect(availableCreateKinds()).toEqual(["expense", "income", "transfer"]);
    setInvestmentsClosed(false);
    expect(availableCreateKinds()).toEqual(["expense", "income", "transfer"]);
  });

  it("单类型判定：买入/卖出恒不可用（创建入口已迁投资页明细页签），三通用 kind 恒可用", () => {
    expect(isCreateKindAvailable("buy")).toBe(false);
    expect(isCreateKindAvailable("sell")).toBe(false);
    expect(isCreateKindAvailable("expense")).toBe(true);
    expect(isCreateKindAvailable("income")).toBe(true);
    expect(isCreateKindAvailable("transfer")).toBe(true);
  });
});

describe("主列表行集与类型收窄不随创建入口收窄变化（ADR-0135 / issue #1783）", () => {
  it("主列表不呈现投资行，类型下拉恒为四通用 kind（呈现面与创建入口正交）", async () => {
    setTxnDb([
      makeTxn(1, "acc-1", { kind: "buy" }),
      makeTxn(2, "acc-1", { kind: "sell" }),
      makeTxn(3, "acc-1", { kind: "expense" }),
    ]);
    const wrapper = await mountView();
    const text = wrapper.text();
    expect(text).not.toContain("买入");
    expect(text).not.toContain("卖出");
    expect(text).toContain("共 1 条");
    const kindFilter = wrapper
      .findAllComponents(AppSelect)
      .map((select) => select.findComponent(NSelect).props("options") as Array<{ value: string }>)
      .find((options) => options.some((option) => option.value === "expense"));
    expect(kindFilter, "类型筛选应存在").toBeDefined();
    expect(kindFilter!.map((option) => option.value)).toEqual([
      "income",
      "expense",
      "transfer",
      "refund",
    ]);
  });
});
