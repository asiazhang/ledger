import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import PlanDetailModal from "@/scheduled/PlanDetailModal.vue";
import { mountFlushed } from "@ledger/test-support/mount";
import { makeOccurrence } from "../factories";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { MOBILE_CARD_CLASS } from "@ledger/ui-kit/app-modal.css.ts";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { parseCalcTerms } from "@ledger/test-support/style-value";
import type {
  Account,
  Category,
  Merchant,
  ScheduledTransaction,
  ScheduledTransactionDetail,
  ScheduledTransactionOccurrence,
} from "@ledger/types";

const pushMock = vi.hoisted(() => vi.fn());
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const cny = refCurrencies[0];

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    name: "招商银行",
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
  },
];

const mockCategories: Category[] = [
  {
    id: "cat-1",
    name: "订阅服务",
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

const mockMerchants: Merchant[] = [];

function makeCore(partial: Partial<ScheduledTransaction> & { id: string }): ScheduledTransaction {
  return {
    kind: "subscription",
    status: "active",
    account_id: "acc-1",
    category_id: "cat-1",
    amount_cents: 1500,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: null,
    start_date: "2026-01-01",
    note: "视频会员",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    ...partial,
  };
}

interface DetailParts {
  pending?: ScheduledTransactionOccurrence[];
  failed?: ScheduledTransactionOccurrence[];
  completed?: ScheduledTransactionOccurrence[];
  cancelled?: ScheduledTransactionOccurrence[];
  extension?: ScheduledTransactionDetail["extension"];
}

function makeDetail(
  core: ScheduledTransaction,
  parts: DetailParts = {},
): ScheduledTransactionDetail {
  const pending = parts.pending ?? [];
  const failed = parts.failed ?? [];
  const completed = parts.completed ?? [];
  const cancelled = parts.cancelled ?? [];
  return {
    core,
    extension: parts.extension ?? {
      scheduled_transaction_id: core.id,
      merchant_id: null,
      policy_id: null,
    },
    pending_occurrences: pending,
    completed_occurrences: completed.length,
    completed_amount_cents: completed.reduce((sum, o) => sum + o.amount_cents, 0),
    occurrences: [...pending, ...failed, ...completed, ...cancelled],
  };
}

let mockDetails = new Map<string, ScheduledTransactionDetail>();

function q(sel: string): HTMLElement | null {
  return document.body.querySelector(sel);
}

function exists(sel: string): boolean {
  return q(sel) !== null;
}

async function click(sel: string) {
  const el = q(sel);
  expect(el, `元素 ${sel} 应存在`).not.toBeNull();
  (el as HTMLElement).click();
  await flushPromises();
}

async function mountModal() {
  return mountFlushed(PlanDetailModal);
}

async function openModal(wrapper: ReturnType<typeof mount>, id = "plan-1") {
  const vm = wrapper.vm as unknown as { open: (id: string) => Promise<void> };
  await vm.open(id);
  await flushPromises();
}

beforeEach(async () => {
  pushMock.mockReset();
  mockDetails = new Map();
  const seam = wireInvokeSeam({
    defaults: {
      list_accounts: mockAccounts,
      list_categories: mockCategories,
      list_merchants: mockMerchants,
    },
    overrides: {
      get_scheduled_transaction_detail: (args) => {
        const detail = mockDetails.get(String(args?.id));
        return detail ? Promise.resolve(detail) : Promise.reject(new Error("无此计划详情"));
      },
      execute_scheduled_occurrence: (args) => {
        const { occurrence_id } = (args?.input ?? {}) as { occurrence_id: string };
        for (const [id, d] of mockDetails) {
          if (
            !d.occurrences.some(
              (o) => o.id === occurrence_id && (o.status === "failed" || o.status === "pending"),
            )
          ) {
            continue;
          }
          mockDetails.set(id, {
            ...d,
            occurrences: d.occurrences.map((o) =>
              o.id === occurrence_id ? { ...o, status: "completed" as const } : o,
            ),
          });
        }
        return "txn-new";
      },
      expand_scheduled_occurrences: (args) => {
        const planId = String(args?.id);
        const d = mockDetails.get(planId);
        if (!d) return Promise.reject(new Error("无此计划详情"));
        const last = [...d.occurrences].sort((a, b) =>
          b.scheduled_date.localeCompare(a.scheduled_date),
        )[0];
        const newDate = `${Number(last?.scheduled_date.slice(0, 4) ?? "2026") + 1}-01-01`;
        const occ = makeOccurrence({
          id: "occ-expanded",
          scheduled_transaction_id: planId,
          scheduled_date: newDate,
        });
        mockDetails.set(planId, {
          ...d,
          occurrences: [...d.occurrences, occ],
        });
        return Promise.resolve([occ.id]);
      },
    },
    refreshReferenceStores: true,
  });
  await seam.ready;
});

describe("PlanDetailModal 期次列表（issue #205）", () => {
  it("展示日期、金额、状态，待执行/失败/已完成按日期升序合并", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o2", scheduled_date: "2026-04-01" })],
        failed: [makeOccurrence({ id: "f1", scheduled_date: "2026-02-01", status: "failed" })],
        completed: [
          makeOccurrence({
            id: "c1",
            scheduled_date: "2026-01-01",
            status: "completed",
            transaction_id: "txn-1",
          }),
        ],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    const text = document.body.textContent ?? "";
    expect(text.indexOf("2026-01-01")).toBeLessThan(text.indexOf("2026-02-01"));
    expect(text.indexOf("2026-02-01")).toBeLessThan(text.indexOf("2026-04-01"));
    expect(q('[data-testid="occ-status-c1"]')!.textContent).toBe("已完成");
    expect(q('[data-testid="occ-status-f1"]')!.textContent).toBe("失败");
    expect(q('[data-testid="occ-status-o2"]')!.textContent).toBe("待执行");
    expect(text).toContain(formatAmount(1500, cny));
  });

  it("操作按钮状态门控：failed 为重试、已到期/逾期 pending 为立即执行、未来 pending 与已完成无操作（#2569）", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [
          makeOccurrence({ id: "o-due", scheduled_date: "2026-02-01" }),
          makeOccurrence({ id: "o-future", scheduled_date: "2099-01-01" }),
        ],
        failed: [makeOccurrence({ id: "f1", scheduled_date: "2026-01-15", status: "failed" })],
        completed: [makeOccurrence({ id: "c1", status: "completed" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(exists('[data-testid="occ-retry-f1"]')).toBe(true);
    expect(exists('[data-testid="occ-execute-f1"]')).toBe(false);
    expect(exists('[data-testid="occ-execute-o-due"]')).toBe(true);
    expect(q('[data-testid="occ-execute-o-due"]')!.textContent).toContain("立即执行");
    expect(exists('[data-testid="occ-retry-o-due"]')).toBe(false);
    expect(exists('[data-testid="occ-execute-o-future"]')).toBe(false);
    expect(exists('[data-testid="occ-retry-o-future"]')).toBe(false);
    expect(exists('[data-testid="occ-retry-c1"]')).toBe(false);
    expect(exists('[data-testid="occ-execute-c1"]')).toBe(false);
  });

  it("已到期/逾期 pending 点击「立即执行」走同一执行命令并更新为已完成；非 active 计划隐藏执行入口（#2569）", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "p-due", scheduled_date: "2026-02-01" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    await click('[data-testid="occ-execute-p-due"]');
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "execute_scheduled_occurrence")).toBe(
      true,
    );
    expect(q('[data-testid="occ-status-p-due"]')!.textContent).toBe("已完成");
    expect(exists('[data-testid="occ-execute-p-due"]')).toBe(false);

    mockDetails.set(
      "plan-paused",
      makeDetail(makeCore({ id: "plan-paused", status: "paused" }), {
        pending: [makeOccurrence({ id: "p-paused", scheduled_date: "2026-02-01" })],
        failed: [
          makeOccurrence({ id: "f-paused", scheduled_date: "2026-01-01", status: "failed" }),
        ],
      }),
    );
    await openModal(wrapper, "plan-paused");
    expect(exists('[data-testid="occ-execute-p-paused"]')).toBe(false);
    expect(exists('[data-testid="occ-retry-f-paused"]')).toBe(false);
  });

  it("点击重试走既有单期执行命令，成功后期次状态更新", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        failed: [makeOccurrence({ id: "f1", scheduled_date: "2026-02-01", status: "failed" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    await click('[data-testid="occ-retry-f1"]');
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "execute_scheduled_occurrence")).toBe(
      true,
    );
    expect(q('[data-testid="occ-status-f1"]')!.textContent).toBe("已完成");
    expect(exists('[data-testid="occ-retry-f1"]')).toBe(false);
  });

  it("已取消期次可见且无重试入口（取消计划的历史期次不丢失）", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        cancelled: [makeOccurrence({ id: "x1", status: "cancelled" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(q('[data-testid="occ-status-x1"]')!.textContent).toBe("已取消");
    expect(exists('[data-testid="occ-retry-x1"]')).toBe(false);
  });

  it("详情加载失败时显示加载失败占位", async () => {
    const wrapper = await mountModal();
    await openModal(wrapper, "missing");
    expect(exists('[data-testid="occ-load-failed"]')).toBe(true);
  });
});

describe("PlanDetailModal 展开更多期次（issue #205）", () => {
  it("active 计划点击展开走既有期次展开命令并刷新，窗口外期次可见", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o1", scheduled_date: "2026-12-01" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    await click('[data-testid="occ-expand"]');
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "expand_scheduled_occurrences")).toBe(
      true,
    );
    expect(exists('[data-testid="occ-date-occ-expanded"]')).toBe(true);
  });

  it("非 active 计划不显示展开按钮（后端同口径）", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1", status: "cancelled" }), {
        pending: [],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(exists('[data-testid="occ-expand"]')).toBe(false);
  });

  it("有限期数计划期次已全部生成后不显示展开按钮", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1", kind: "installment" }), {
        pending: [makeOccurrence({ id: "o1" })],
        failed: [makeOccurrence({ id: "f1", scheduled_date: "2026-02-01", status: "failed" })],
        completed: [
          makeOccurrence({ id: "c1", scheduled_date: "2026-01-01", status: "completed" }),
        ],
        extension: {
          scheduled_transaction_id: "plan-1",
          merchant_id: null,
          total_amount_cents: 4500,
          total_occurrences: 3,
        },
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(exists('[data-testid="occ-expand"]')).toBe(false);
  });
});

describe("PlanDetailModal 移动档全屏化（issue #844）", () => {
  it("lg 表格详情弹窗移动档呈全屏化结构：卡片钩子类 + 近全屏尺寸 + 期次表在场", async () => {
    setFakeMedia({ width: 390 });
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o1", scheduled_date: "2026-04-01" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);

    const card = document.body.querySelector(".n-card");
    expect(card, "卡片应存在").not.toBeNull();
    expect(card!.classList.contains(MOBILE_CARD_CLASS)).toBe(true);
    expect(parseCalcTerms((card as HTMLElement).style.width)).toEqual({ vw: 100, px: -32 });
    expect(document.body.querySelector(".n-card-content .n-data-table")).not.toBeNull();
  });
});

describe("PlanDetailModal 期次细节打磨（#2303）", () => {
  it("状态语义标签：失败为 error 色、待执行为 warning、已完成为 success", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o1", scheduled_date: "2026-04-01" })],
        failed: [makeOccurrence({ id: "f1", scheduled_date: "2026-02-01", status: "failed" })],
        completed: [
          makeOccurrence({ id: "c1", scheduled_date: "2026-01-01", status: "completed" }),
        ],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    const { NTag } = await import("naive-ui");
    const tagOf = (id: string) =>
      wrapper
        .findAllComponents(NTag)
        .find((tag) => tag.text() === q(`[data-testid="occ-status-${id}"]`)!.textContent);
    expect(tagOf("f1")!.props("type")).toBe("error");
    expect(tagOf("o1")!.props("type")).toBe("warning");
    expect(tagOf("c1")!.props("type")).toBe("success");
  });

  it("状态筛选：默认全部按日期升序；点「失败」只显示失败期次；计数缀在钮上", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o1", scheduled_date: "2026-04-01" })],
        failed: [makeOccurrence({ id: "f1", scheduled_date: "2026-02-01", status: "failed" })],
        completed: [
          makeOccurrence({ id: "c1", scheduled_date: "2026-01-01", status: "completed" }),
        ],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(q('[data-testid="occ-filter-all"]')!.textContent).toContain("全部 (3)");
    expect(q('[data-testid="occ-filter-failed"]')!.textContent).toContain("失败 (1)");
    expect(q('[data-testid="occ-filter-pending"]')!.textContent).toContain("待执行 (1)");

    await click('[data-testid="occ-filter-failed"]');
    expect(exists('[data-testid="occ-status-f1"]')).toBe(true);
    expect(exists('[data-testid="occ-status-c1"]')).toBe(false);
    expect(exists('[data-testid="occ-status-o1"]')).toBe(false);

    await click('[data-testid="occ-filter-all"]');
    expect(exists('[data-testid="occ-status-c1"]')).toBe(true);
  });
});

describe("PlanDetailModal 错误重试、空态单源与逾期标注（#2571 中1/中5/低11）", () => {
  it("加载失败显示重试钮，恢复后点击重试出期次（删除接线即红）", async () => {
    const wrapper = await mountModal();
    await openModal(wrapper, "missing");
    expect(exists('[data-testid="occ-load-failed"]')).toBe(true);
    expect(exists('[data-testid="occ-load-retry"]')).toBe(true);
    mockDetails.set(
      "missing",
      makeDetail(makeCore({ id: "missing" }), {
        pending: [makeOccurrence({ id: "o1", scheduled_date: "2026-04-01" })],
      }),
    );
    await click('[data-testid="occ-load-retry"]');
    expect(exists('[data-testid="occ-date-o1"]')).toBe(true);
  });

  it("筛选为空只有一处空态（#empty 插槽），不双显", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o1", scheduled_date: "2026-04-01" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    await click('[data-testid="occ-filter-failed"]');
    const empties = document.body.querySelectorAll('[data-testid="occ-empty"]');
    expect(empties.length).toBe(1);
    expect(empties[0].textContent).toContain("暂无期次");
  });

  it("逾期 pending 期次在详情内标注已逾期天数", async () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const now = new Date();
    const past = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3);
    const pastStr = `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}`;
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o-late", scheduled_date: pastStr })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(q('[data-testid="occ-overdue-o-late"]')?.textContent).toContain("已逾期 3 天");
  });

  it("已完成期次带 transaction_id 时显示查看流水并跳 transactions 深链（#2574）", async () => {
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        completed: [
          makeOccurrence({ id: "c1", status: "completed", transaction_id: "txn-1" }),
          makeOccurrence({ id: "c2", status: "completed", transaction_id: null }),
        ],
        pending: [makeOccurrence({ id: "o1" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(exists('[data-testid="occ-view-transaction-c1"]')).toBe(true);
    expect(q('[data-testid="occ-view-transaction-c1"]')!.textContent).toContain("查看流水");
    expect(exists('[data-testid="occ-view-transaction-c2"]')).toBe(false);
    expect(exists('[data-testid="occ-view-transaction-o1"]')).toBe(false);
    await click('[data-testid="occ-view-transaction-c1"]');
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: { focus: "txn-1" },
    });
  });

  it("触控轴筛选钮与展开钮挂 touch-hit-area（弹窗 teleport 至 body）", async () => {
    setFakeMedia({ width: 1280, hover: "none", pointer: "coarse" });
    mockDetails.set(
      "plan-1",
      makeDetail(makeCore({ id: "plan-1" }), {
        pending: [makeOccurrence({ id: "o1", scheduled_date: "2026-04-01" })],
      }),
    );
    const wrapper = await mountModal();
    await openModal(wrapper);
    expect(q('[data-testid="occ-filter-all"]')!.classList.contains("touch-hit-area")).toBe(true);
    expect(q('[data-testid="occ-expand"]')!.classList.contains("touch-hit-area")).toBe(true);
  });
});
