import { beforeEach, describe, expect, it } from "vitest";
import { installMockBackend } from "./index";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";

beforeEach(() => {
  installMockBackend();
});

function captureLedgerChanged(): () => number {
  let count = 0;
  void listen("ledger:changed", () => {
    count++;
  });
  return () => count;
}

interface PolicyRow {
  id: string;
  insurer_id: string;
  policy_number: string;
  product_name: string;
  end_date: string | null;
  is_deleted: boolean;
}

interface StatsRow {
  policy_id: string;
  native_currency: string;
  total_paid_native_cents: number;
  total_inflow_native_cents: number;
  next_charge_date: string | null;
  is_expired: boolean;
}

async function statsOf(policyId: string): Promise<StatsRow> {
  const rows = await invoke<StatsRow[]>("list_policy_stats");
  const row = rows.find((r) => r.policy_id === policyId);
  if (!row) throw new Error(`测试辅助：统计行缺席 ${policyId}`);
  return row;
}

async function createPolicy(endDate: string | null = "2036-01-09"): Promise<string> {
  return invoke<string>("create_policy", {
    input: {
      insurer_id: "mock-ins-pingan",
      policy_number: "PA-SELF-1",
      product_name: "重疾险",
      start_date: "2026-01-10",
      end_date: endDate,
      coverage_amount_cents: 30_000_000,
      coverage_currency_code: "CNY",
    },
  });
}

describe("保单列表读：夹具投影与保司咬合", () => {
  it("列表与统计行一一对应，保司引用咬合保司字典", async () => {
    const rows = await invoke<PolicyRow[]>("list_policies");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map((r) => r.id)).toContain("mock-policy-active");

    const insurers = await invoke<Array<{ id: string }>>("list_insurers");
    const insurerIds = new Set(insurers.map((i) => i.id));
    expect(rows.every((r) => insurerIds.has(r.insurer_id))).toBe(true);

    const stats = await invoke<StatsRow[]>("list_policy_stats");
    expect(stats.map((s) => s.policy_id).sort()).toEqual(rows.map((r) => r.id).sort());
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke("list_policies");
    await invoke("list_policy_stats");
    expect(changed()).toBe(0);
  });
});

describe("保单统计读：挂单直和 + 到期态实时推导", () => {
  it("自建到期保单：止日早于替身今日即已到期、无挂靠协议下期扣款 null", async () => {
    const id = await createPolicy("2026-12-14");
    expect(await statsOf(id)).toMatchObject({
      total_paid_native_cents: 0,
      total_inflow_native_cents: 0,
      next_charge_date: null,
      is_expired: true,
    });
  });

  it("到期态随保障期间止实时推导：止日空 = 长期恒未到期，跨替身今日翻转", async () => {
    const id = await createPolicy("2027-06-30");
    const base = {
      insurer_id: "mock-ins-pingan",
      policy_number: "PA-SELF-1",
      product_name: "重疾险",
      start_date: "2026-01-10",
    };

    await invoke<void>("update_policy", {
      id,
      input: { ...base, end_date: "2026-12-14" },
    });
    expect((await statsOf(id)).is_expired).toBe(true);

    await invoke<void>("update_policy", {
      id,
      input: { ...base, end_date: "2026-12-15" },
    });
    expect((await statsOf(id)).is_expired).toBe(false);

    await invoke<void>("update_policy", {
      id,
      input: { ...base, end_date: null },
    });
    expect((await statsOf(id)).is_expired).toBe(false);
  });

  it("保费挂单可对账：自建保单记保费后已缴直和同步，软删该笔后收窄回零", async () => {
    const id = await createPolicy();
    expect((await statsOf(id)).total_paid_native_cents).toBe(0);

    const txnId = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 360_000,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        policy_id: id,
        date: "2026-02-05",
        note: "自建保费",
      },
    });
    expect((await statsOf(id)).total_paid_native_cents).toBe(360_000);

    await invoke<void>("delete_transaction", { id: txnId });
    expect((await statsOf(id)).total_paid_native_cents).toBe(0);
  });
});

describe("保单写闭环：建保单 → 列表出现 → 记保费 → 统计变化", () => {
  it("create_policy 落内存，列表与统计行出现（零合计），恰发一次信号", async () => {
    const changed = captureLedgerChanged();
    const id = await invoke<string>("create_policy", {
      input: {
        insurer_id: "mock-ins-pingan",
        policy_number: "PA-2026-0102",
        product_name: "重疾险",
        start_date: "2026-01-10",
        end_date: "2036-01-09",
        coverage_amount_cents: 30_000_000,
        coverage_currency_code: "CNY",
      },
    });
    expect(id).toBeTruthy();
    expect(changed()).toBe(1);

    const rows = await invoke<PolicyRow[]>("list_policies");
    expect(rows.find((r) => r.id === id)).toMatchObject({
      insurer_id: "mock-ins-pingan",
      product_name: "重疾险",
    });
    expect(await statsOf(id)).toMatchObject({
      total_paid_native_cents: 0,
      total_inflow_native_cents: 0,
      next_charge_date: null,
      is_expired: false,
    });
  });

  it("记一笔保费（create_transaction 挂 policy_id）→ 统计已缴相对增量", async () => {
    const before = await statsOf("mock-policy-active");

    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 360_000,
        currency_code: "CNY",
        account_id: "mock-acc-ewallet",
        policy_id: "mock-policy-active",
        date: "2026-02-05",
        note: "续期保费",
      },
    });
    const after = await statsOf("mock-policy-active");
    expect(after.total_paid_native_cents).toBe(before.total_paid_native_cents + 360_000);
    expect(after.total_inflow_native_cents).toBe(before.total_inflow_native_cents);
  });

  it("理赔流入（income 挂自建到期保单）只进流入合计", async () => {
    const id = await createPolicy("2026-01-14");
    await invoke<string>("create_transaction", {
      input: {
        kind: "income",
        amount_cents: 20_000,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        policy_id: id,
        date: "2026-01-08",
        note: "意外医疗理赔",
      },
    });
    const row = await statsOf(id);
    expect(row.total_paid_native_cents).toBe(0);
    expect(row.total_inflow_native_cents).toBe(20_000);
  });

  it("create_policy 保司不存在拒绝：不落行不发信号", async () => {
    const changed = captureLedgerChanged();
    await expect(
      invoke("create_policy", {
        input: {
          insurer_id: "mock-ins-404",
          policy_number: "X-1",
          product_name: "无源保单",
          start_date: "2026-01-01",
        },
      }),
    ).rejects.toThrow(/保司不存在/);
    expect(changed()).toBe(0);
  });

  it("update_policy 全量替换静态要素；维持既有保司可编辑（换保司才校验在用）", async () => {
    const id = await createPolicy();
    const changed = captureLedgerChanged();
    await invoke<void>("update_policy", {
      id,
      input: {
        insurer_id: "mock-ins-pingan",
        policy_number: "PA-SELF-1-R",
        product_name: "重疾险（改）",
        start_date: "2026-01-10",
        end_date: "2027-06-30",
        note: "批注更新",
      },
    });
    expect(changed()).toBe(1);

    const rows = await invoke<PolicyRow[]>("list_policies");
    expect(rows.find((r) => r.id === id)).toMatchObject({
      policy_number: "PA-SELF-1-R",
      product_name: "重疾险（改）",
    });

    await expect(
      invoke("update_policy", {
        id,
        input: {
          insurer_id: "mock-ins-404",
          policy_number: "X-2",
          product_name: "换关失败",
          start_date: "2026-01-10",
        },
      }),
    ).rejects.toThrow(/保司不存在/);
  });

  it("delete_policy 软删自建保单：列表与统计行同步缺席、保费交易保留，恰发一次信号", async () => {
    const id = await createPolicy();
    const txnId = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 100_000,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        policy_id: id,
        date: "2026-02-05",
        note: "待删保单保费",
      },
    });

    const changed = captureLedgerChanged();
    await invoke<void>("delete_policy", { id });
    expect(changed()).toBe(1);

    const rows = await invoke<PolicyRow[]>("list_policies");
    expect(rows.map((r) => r.id)).not.toContain(id);
    const stats = await invoke<StatsRow[]>("list_policy_stats");
    expect(stats.find((r) => r.policy_id === id)).toBeUndefined();

    const txns = await invoke<{ items: Array<{ id: string }> }>("list_transactions");
    expect(txns.items.map((t) => t.id)).toContain(txnId);
  });
});
