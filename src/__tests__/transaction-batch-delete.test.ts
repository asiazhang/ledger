import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { Transaction } from "@ledger/types";
import { makeTransaction } from "./factories";
import {
  checkedRowKeysForSelection,
  isBatchSelectableRow,
  syncSelectionFromCheckedRowKeys,
  useBatchDeleteSelection,
} from "@/transaction/useBatchDeleteSelection";
import type { ExpandedTransactionRow } from "@/transaction/transaction-columns";

function row(id: string, purchaseIndex = -1): ExpandedTransactionRow {
  return { ...makeTransaction({ id }), purchaseIndex };
}

function asRows(rows: ExpandedTransactionRow[]): Transaction[] {
  return rows as unknown as Transaction[];
}

describe("批量删除选中集（交易 id 为键）", () => {
  it("普通行与购买项首行可选，购买项子行不可选", () => {
    expect(isBatchSelectableRow(row("a"))).toBe(true);
    expect(isBatchSelectableRow(row("b", 0))).toBe(true);
    expect(isBatchSelectableRow(row("b", 1))).toBe(false);
    expect(isBatchSelectableRow(row("b", 2))).toBe(false);
  });

  it("派生 checkedRowKeys 只含可选行，展开子行不出现", () => {
    const rows = asRows([row("a"), row("b", 0), row("b", 1), row("b", 2), row("c")]);
    const keys = checkedRowKeysForSelection(rows, new Set(["a", "b", "c"]));
    expect(keys).toEqual(["a:-1", "b:0", "c:-1"]);
  });

  it("展开子行的 key 进入同步结果时被忽略，不误选父交易", () => {
    const rows = asRows([row("b", 0), row("b", 1), row("b", 2)]);
    const next = syncSelectionFromCheckedRowKeys(["b:1", "b:2"], rows, new Set());
    expect(next.size).toBe(0);
  });

  it("多展开行同选时按父交易 id 去重计一笔", () => {
    const rows = asRows([row("b", 0), row("b", 1), row("c")]);
    const next = syncSelectionFromCheckedRowKeys(["b:0", "c:-1"], rows, new Set());
    expect([...next].sort()).toEqual(["b", "c"]);
  });

  it("跨页保持：当前页取消勾选不清除其他页已选", () => {
    const page2 = asRows([row("p2-a"), row("p2-b")]);
    const current = new Set(["p1-a", "p2-a", "p2-b"]);
    const next = syncSelectionFromCheckedRowKeys([], page2, current);
    expect([...next]).toEqual(["p1-a"]);
  });

  it("跨页保持：当前页勾选加入已有跨页选中", () => {
    const page2 = asRows([row("p2-a"), row("p2-b")]);
    const next = syncSelectionFromCheckedRowKeys(["p2-b:-1"], page2, new Set(["p1-a"]));
    expect([...next].sort()).toEqual(["p1-a", "p2-b"]);
  });
});

describe("useBatchDeleteSelection 确认流", () => {
  it("请求删除打开确认，取消不调用批量命令且保留选中", async () => {
    const deleteTransactions = vi.fn().mockResolvedValue(undefined);
    const batch = useBatchDeleteSelection({
      deleteTransactions,
      onSuccess: vi.fn(),
      onError: vi.fn(),
    });
    batch.toggleMode();
    batch.onCheckedRowKeys(["a:-1"], asRows([row("a")]));
    await nextTick();
    expect(batch.selectedCount.value).toBe(1);

    batch.requestDelete();
    expect(batch.confirmOpen.value).toBe(true);

    batch.cancelDelete();
    expect(batch.confirmOpen.value).toBe(false);
    expect(deleteTransactions).not.toHaveBeenCalled();
    expect(batch.selectedCount.value).toBe(1);
  });

  it("确认后单次调用批量命令携带全部选中 id，成功清选中并退出模式", async () => {
    const onSuccess = vi.fn();
    const deleteTransactions = vi.fn().mockResolvedValue(undefined);
    const batch = useBatchDeleteSelection({
      deleteTransactions,
      onSuccess,
      onError: vi.fn(),
    });
    batch.toggleMode();
    batch.onCheckedRowKeys(["a:-1", "b:0"], asRows([row("a"), row("b", 0), row("b", 1)]));
    batch.requestDelete();

    await batch.confirmDelete();

    expect(deleteTransactions).toHaveBeenCalledTimes(1);
    expect(deleteTransactions).toHaveBeenCalledWith(expect.arrayContaining(["a", "b"]));
    expect(deleteTransactions.mock.calls[0][0]).toHaveLength(2);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(batch.selectedCount.value).toBe(0);
    expect(batch.selectMode.value).toBe(false);
    expect(batch.confirmOpen.value).toBe(false);
  });

  it("失败保留选中与模式、关闭确认框并回调错误", async () => {
    const onError = vi.fn();
    const deleteTransactions = vi.fn().mockRejectedValue(new Error("boom"));
    const batch = useBatchDeleteSelection({
      deleteTransactions,
      onSuccess: vi.fn(),
      onError,
    });
    batch.toggleMode();
    batch.onCheckedRowKeys(["a:-1"], asRows([row("a")]));
    batch.requestDelete();

    await batch.confirmDelete();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(batch.selectedCount.value).toBe(1);
    expect(batch.selectMode.value).toBe(true);
    expect(batch.confirmOpen.value).toBe(false);
    expect(batch.submitting.value).toBe(false);
  });

  it("空选中请求删除不开确认框", () => {
    const batch = useBatchDeleteSelection({
      deleteTransactions: vi.fn().mockResolvedValue(undefined),
      onSuccess: vi.fn(),
      onError: vi.fn(),
    });
    batch.toggleMode();
    batch.requestDelete();
    expect(batch.confirmOpen.value).toBe(false);
  });
});
