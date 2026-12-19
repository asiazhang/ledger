import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { mockInvoke } from "@ledger/test-support/invoke-mock";
import {
  HIDEABLE_TRANSACTION_COLUMN_KEYS,
  parseHiddenColumns,
  parseHideInvestmentRelated,
  useTransactionViewPreferencesStore,
} from "@/transaction/transaction-view-preferences";
import {
  VIEW_STATE_KEYS,
  getSavedHideInvestmentRelated,
  getSavedTransactionHiddenColumns,
  saveSidebarOrders,
} from "@ledger/utils/view-state";

function reboot() {
  setActivePinia(createPinia());
}

describe("parseHideInvestmentRelated 解析防御（布尔偏好：脏值整体回默认关，ADR-0136）", () => {
  it.each([null, undefined, "true", "false", 1, 0, {}, { value: true }, [], "on"])(
    "脏值 %p 回默认关",
    (raw) => {
      expect(parseHideInvestmentRelated(raw)).toBe(false);
    },
  );

  it("仅布尔值合法：true 为开，false 为关", () => {
    expect(parseHideInvestmentRelated(true)).toBe(true);
    expect(parseHideInvestmentRelated(false)).toBe(false);
  });
});

describe("store 读路径：默认关 + 跨启动保持（issue #1811 验收判据）", () => {
  it("无记录启动：默认关", () => {
    reboot();
    expect(useTransactionViewPreferencesStore().hideInvestmentRelated).toBe(false);
  });

  it("存储脏值启动：整体回默认关，不产生非法状态", () => {
    for (const dirty of ['"true"', "1", "null", '{"v":true}']) {
      localStorage.setItem(VIEW_STATE_KEYS.hideInvestmentRelated, dirty);
      reboot();
      expect(useTransactionViewPreferencesStore().hideInvestmentRelated).toBe(false);
    }
  });

  it("开启后重启仍在：偏好跨启动保持（仅本机设备，无记录才回默认关）", () => {
    reboot();
    useTransactionViewPreferencesStore().setHideInvestmentRelated(true);
    reboot();
    expect(useTransactionViewPreferencesStore().hideInvestmentRelated).toBe(true);
    expect(getSavedHideInvestmentRelated()).toBe(true);
  });
});

describe("store 写路径：点选即写 + 默认态无记录（ADR-0116 家族先例同构）", () => {
  it("开启即写：内存态与 localStorage 同步", () => {
    reboot();
    useTransactionViewPreferencesStore().setHideInvestmentRelated(true);
    expect(useTransactionViewPreferencesStore().hideInvestmentRelated).toBe(true);
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideInvestmentRelated)).toBe("true");
  });

  it("关闭即删记录：默认态 = 无记录，下次启动回默认关", () => {
    reboot();
    const store = useTransactionViewPreferencesStore();
    store.setHideInvestmentRelated(true);
    store.setHideInvestmentRelated(false);
    expect(store.hideInvestmentRelated).toBe(false);
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideInvestmentRelated)).toBeNull();
  });

  it("同值重复设置 no-op：目标态与当前态相同不产生存储写入", () => {
    reboot();
    const store = useTransactionViewPreferencesStore();
    store.setHideInvestmentRelated(true);
    store.setHideInvestmentRelated(true);
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideInvestmentRelated)).toBe("true");
    store.setHideInvestmentRelated(false);
    store.setHideInvestmentRelated(false);
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideInvestmentRelated)).toBeNull();
  });
});

describe("边界：零后端调用、不触碰其他 ViewState 存储（不入 SQLite / 备份 / 同步）", () => {
  it("读 / 写偏好不调用任何后端命令（不入账本 SQLite、不参与多端同步）", () => {
    reboot();
    const store = useTransactionViewPreferencesStore();
    store.setHideInvestmentRelated(true);
    expect(store.hideInvestmentRelated).toBe(true);
    store.setHideInvestmentRelated(false);
    expect(store.hideInvestmentRelated).toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("写偏好不改写其他视图状态存储（同族隔离）", () => {
    const orders = { bookkeeping: ["transactions", "accounts", "budget"] };
    saveSidebarOrders(orders);
    reboot();
    useTransactionViewPreferencesStore().setHideInvestmentRelated(true);
    expect(JSON.parse(localStorage.getItem(VIEW_STATE_KEYS.sidebarOrder) as string)).toEqual(
      orders,
    );
  });
});

describe("parseHiddenColumns 解析防御（仅低频列可隐，主列与脏值整体剔除，issue #2334）", () => {
  it("脏值整体回默认空：非数组一律空", () => {
    for (const raw of [null, undefined, "merchant_id", 1, {}, true]) {
      expect(parseHiddenColumns(raw)).toEqual([]);
    }
  });

  it("仅商户/来源合法：主列与未知键剔除、非字符串剔除、重复去重", () => {
    expect(
      parseHiddenColumns([
        "date",
        "merchant_id",
        "amount_native_cents",
        "note",
        "source",
        "merchant_id",
        "actions",
        42,
        null,
        "unknown",
      ]),
    ).toEqual(["merchant_id", "source"]);
    expect(HIDEABLE_TRANSACTION_COLUMN_KEYS).toEqual(["merchant_id", "source"]);
  });

  it("脏存储启动：含主列的记录只保留低频列，不产生主列隐藏态", () => {
    localStorage.setItem(
      VIEW_STATE_KEYS.transactionHiddenColumns,
      JSON.stringify(["date", "note", "source"]),
    );
    reboot();
    expect(useTransactionViewPreferencesStore().hiddenColumns).toEqual(["source"]);
  });
});

describe("hiddenColumns store 写路径：即时持久 + 空集删记录 + 主列不可隐（issue #2334）", () => {
  it("无记录启动默认空隐藏", () => {
    reboot();
    expect(useTransactionViewPreferencesStore().hiddenColumns).toEqual([]);
  });

  it("隐藏商户即写设备存储，重启仍在", () => {
    reboot();
    useTransactionViewPreferencesStore().setColumnHidden("merchant_id", true);
    expect(useTransactionViewPreferencesStore().hiddenColumns).toEqual(["merchant_id"]);
    expect(getSavedTransactionHiddenColumns()).toEqual(["merchant_id"]);
    reboot();
    expect(useTransactionViewPreferencesStore().hiddenColumns).toEqual(["merchant_id"]);
  });

  it("恢复显示到空集即删记录，下次启动回默认全显", () => {
    reboot();
    const store = useTransactionViewPreferencesStore();
    store.setColumnHidden("merchant_id", true);
    store.setColumnHidden("source", true);
    expect(store.hiddenColumns).toEqual(["merchant_id", "source"]);
    store.setColumnHidden("merchant_id", false);
    expect(store.hiddenColumns).toEqual(["source"]);
    expect(getSavedTransactionHiddenColumns()).toEqual(["source"]);
    store.setColumnHidden("source", false);
    expect(store.hiddenColumns).toEqual([]);
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBeNull();
    reboot();
    expect(useTransactionViewPreferencesStore().hiddenColumns).toEqual([]);
  });

  it("主列程序化隐藏无效：日期/金额/备注等键调用 setColumnHidden 不改变状态也不写存储", () => {
    reboot();
    const store = useTransactionViewPreferencesStore();
    for (const key of [
      "date",
      "kind",
      "category_id",
      "account_id",
      "note",
      "amount_native_cents",
      "actions",
    ]) {
      store.setColumnHidden(key, true);
    }
    expect(store.hiddenColumns).toEqual([]);
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("同值重复设置 no-op", () => {
    reboot();
    const store = useTransactionViewPreferencesStore();
    store.setColumnHidden("merchant_id", true);
    store.setColumnHidden("merchant_id", true);
    expect(store.hiddenColumns).toEqual(["merchant_id"]);
    store.setColumnHidden("merchant_id", false);
    store.setColumnHidden("merchant_id", false);
    expect(store.hiddenColumns).toEqual([]);
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBeNull();
  });
});
