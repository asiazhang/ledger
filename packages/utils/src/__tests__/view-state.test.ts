import { describe, it, expect } from "vitest";
import {
  VIEW_STATE_KEYS,
  getSavedRouteName,
  saveRouteName,
  loadSidebarCollapsed,
  saveSidebarCollapsed,
  getSavedSidebarOrder,
  saveSidebarOrders,
  clearSidebarOrder,
  getSavedContainment,
  saveContainmentLists,
  clearContainment,
  getSavedClosedFeatures,
  saveClosedFeatures,
  clearClosedFeatures,
  getSavedHideInvestmentRelated,
  saveHideInvestmentRelated,
  clearHideInvestmentRelated,
  loadTxEntryMemoryCategory,
  loadTxEntryMemoryMerchant,
  saveTxEntryMemoryCategory,
  saveTxEntryMemoryMerchant,
  getSavedHideUninvestedInstruments,
  saveHideUninvestedInstruments,
  clearHideUninvestedInstruments,
  getSavedTransactionHiddenColumns,
  saveTransactionHiddenColumns,
  clearTransactionHiddenColumns,
  getSavedLastCategoryFormSelection,
  saveLastCategoryFormSelection,
} from "../view-state";

describe("view-state route", () => {
  it("无记录时返回 null", () => {
    expect(getSavedRouteName()).toBeNull();
  });

  it("保存后能读回", () => {
    saveRouteName("reports");
    expect(getSavedRouteName()).toBe("reports");
    expect(localStorage.getItem(VIEW_STATE_KEYS.route)).toBe('"reports"');
  });

  it("损坏的 JSON 回退 null", () => {
    localStorage.setItem(VIEW_STATE_KEYS.route, "not-json{");
    expect(getSavedRouteName()).toBeNull();
  });

  it("非字符串值回退 null（防脏数据）", () => {
    localStorage.setItem(VIEW_STATE_KEYS.route, "123");
    expect(getSavedRouteName()).toBeNull();
  });
});

describe("view-state sidebarCollapsed", () => {
  it("默认展开（false）", () => {
    expect(loadSidebarCollapsed()).toBe(false);
  });

  it("保存折叠后读回并写入 localStorage", () => {
    saveSidebarCollapsed(true);
    expect(loadSidebarCollapsed()).toBe(true);
    expect(localStorage.getItem(VIEW_STATE_KEYS.sidebarCollapsed)).toBe("true");
  });
});

describe("view-state sidebarOrder（issue #269/#359：key 与读助手，解析归顺序模块）", () => {
  it("无记录时返回 null", () => {
    expect(getSavedSidebarOrder()).toBeNull();
  });

  it("返回已存原始值（组内序对象不做解析，防御归顺序模块）", () => {
    const grouped = { bookkeeping: ["transactions"], insights: [] };
    localStorage.setItem(VIEW_STATE_KEYS.sidebarOrder, JSON.stringify(grouped));
    expect(getSavedSidebarOrder()).toEqual(grouped);
  });

  it("旧平铺数组原样透传（由顺序解析整体回退默认序，issue #359）", () => {
    localStorage.setItem(VIEW_STATE_KEYS.sidebarOrder, '["reports","transactions"]');
    expect(getSavedSidebarOrder()).toEqual(["reports", "transactions"]);
  });

  it("损坏的 JSON 回退 null", () => {
    localStorage.setItem(VIEW_STATE_KEYS.sidebarOrder, "not-json{");
    expect(getSavedSidebarOrder()).toBeNull();
  });

  it("非对象原始值原样透传（由顺序解析整体回退默认序）", () => {
    localStorage.setItem(VIEW_STATE_KEYS.sidebarOrder, "123");
    expect(getSavedSidebarOrder()).toBe(123);
  });
});

describe("view-state sidebarOrder 写路径（issue #270/#359）", () => {
  it("saveSidebarOrders 写入组内序对象 JSON，getSavedSidebarOrder 读回原始值", () => {
    const orders = {
      bookkeeping: ["transactions", "accounts", "budget", "scheduled"],
      assets: ["investments", "items"],
      insights: ["search", "reports"],
    } as const;
    saveSidebarOrders(orders);
    expect(localStorage.getItem(VIEW_STATE_KEYS.sidebarOrder)).toBe(JSON.stringify(orders));
    expect(getSavedSidebarOrder()).toEqual(orders);
  });

  it("clearSidebarOrder 移除 key，回退无记录态", () => {
    saveSidebarOrders({ bookkeeping: ["transactions"], assets: [], insights: [] });
    clearSidebarOrder();
    expect(localStorage.getItem(VIEW_STATE_KEYS.sidebarOrder)).toBeNull();
    expect(getSavedSidebarOrder()).toBeNull();
  });
});

describe("view-state sidebarContainment（issue #472 / ADR-0063：每组有序收纳清单；key 与读助手，解析归顺序模块）", () => {
  it("无记录时返回 null", () => {
    expect(getSavedContainment()).toBeNull();
  });

  it("返回已存原始值（收纳清单对象不做解析，防御归顺序模块）", () => {
    const lists = { bookkeeping: [], assets: ["policies"], insights: [] };
    localStorage.setItem(VIEW_STATE_KEYS.sidebarContainment, JSON.stringify(lists));
    expect(getSavedContainment()).toEqual(lists);
  });

  it("脏形状原样透传（由收纳解析整体回出厂种子）", () => {
    localStorage.setItem(VIEW_STATE_KEYS.sidebarContainment, '"x"');
    expect(getSavedContainment()).toBe("x");
  });

  it("损坏的 JSON 回退 null", () => {
    localStorage.setItem(VIEW_STATE_KEYS.sidebarContainment, "not-json{");
    expect(getSavedContainment()).toBeNull();
  });
});

describe("view-state sidebarContainment 写路径（issue #472）", () => {
  it("saveContainmentLists 写入收纳清单对象 JSON，getSavedContainment 读回原始值", () => {
    const lists = { bookkeeping: [], assets: ["policies"], insights: [] } as const;
    saveContainmentLists(lists);
    expect(localStorage.getItem(VIEW_STATE_KEYS.sidebarContainment)).toBe(JSON.stringify(lists));
    expect(getSavedContainment()).toEqual(lists);
  });

  it("clearContainment 移除 key，回退无记录态", () => {
    saveContainmentLists({ bookkeeping: [], assets: ["policies"], insights: [] });
    clearContainment();
    expect(localStorage.getItem(VIEW_STATE_KEYS.sidebarContainment)).toBeNull();
    expect(getSavedContainment()).toBeNull();
  });
});

describe("view-state closedFeatures（issue #1241：key 与读写助手，解析归 feature-toggles store）", () => {
  it("无记录时返回 null", () => {
    expect(getSavedClosedFeatures()).toBeNull();
  });

  it("saveClosedFeatures 写入数组 JSON，getSavedClosedFeatures 读回原始值", () => {
    saveClosedFeatures(["investments", "scheduled"]);
    expect(localStorage.getItem(VIEW_STATE_KEYS.closedFeatures)).toBe(
      '["investments","scheduled"]',
    );
    expect(getSavedClosedFeatures()).toEqual(["investments", "scheduled"]);
  });

  it("脏形状原样透传（由解析防御整体回退全开），损坏的 JSON 回退 null", () => {
    localStorage.setItem(VIEW_STATE_KEYS.closedFeatures, '"x"');
    expect(getSavedClosedFeatures()).toBe("x");
    localStorage.setItem(VIEW_STATE_KEYS.closedFeatures, "not-json{");
    expect(getSavedClosedFeatures()).toBeNull();
  });
});

describe("view-state closedFeatures 写路径（issue #1241：空集合删记录）", () => {
  it("clearClosedFeatures 移除 key，回退无记录态", () => {
    saveClosedFeatures(["investments"]);
    clearClosedFeatures();
    expect(localStorage.getItem(VIEW_STATE_KEYS.closedFeatures)).toBeNull();
    expect(getSavedClosedFeatures()).toBeNull();
  });
});

describe("view-state hideInvestmentRelated（issue #1811 / ADR-0136：key 与读写助手，解析归视图偏好 store）", () => {
  it("无记录时返回 null", () => {
    expect(getSavedHideInvestmentRelated()).toBeNull();
  });

  it("saveHideInvestmentRelated 写入 JSON，getSavedHideInvestmentRelated 读回原始值", () => {
    saveHideInvestmentRelated(true);
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideInvestmentRelated)).toBe("true");
    expect(getSavedHideInvestmentRelated()).toBe(true);
  });

  it("脏值原样透传（布尔偏好解析防御整体回默认关，归视图偏好 store），损坏的 JSON 回退 null", () => {
    localStorage.setItem(VIEW_STATE_KEYS.hideInvestmentRelated, '"yes"');
    expect(getSavedHideInvestmentRelated()).toBe("yes");
    localStorage.setItem(VIEW_STATE_KEYS.hideInvestmentRelated, "not-json{");
    expect(getSavedHideInvestmentRelated()).toBeNull();
  });

  it("clearHideInvestmentRelated 移除 key，回退无记录态", () => {
    saveHideInvestmentRelated(true);
    clearHideInvestmentRelated();
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideInvestmentRelated)).toBeNull();
    expect(getSavedHideInvestmentRelated()).toBeNull();
  });
});

describe("view-state txEntryMemory（#2314：按支出/收入分别记住分类/商户）", () => {
  it("无记录时返回 null", () => {
    expect(loadTxEntryMemoryCategory("expense")).toBeNull();
    expect(loadTxEntryMemoryMerchant("income")).toBeNull();
  });

  it("支出与收入的记忆互不串", () => {
    saveTxEntryMemoryCategory("expense", "cat-exp");
    saveTxEntryMemoryCategory("income", "cat-inc");
    saveTxEntryMemoryMerchant("expense", "mch-exp");
    saveTxEntryMemoryMerchant("income", "mch-inc");
    expect(loadTxEntryMemoryCategory("expense")).toBe("cat-exp");
    expect(loadTxEntryMemoryCategory("income")).toBe("cat-inc");
    expect(loadTxEntryMemoryMerchant("expense")).toBe("mch-exp");
    expect(loadTxEntryMemoryMerchant("income")).toBe("mch-inc");
  });

  it("存 null 移除该键，脏值回退 null", () => {
    saveTxEntryMemoryCategory("expense", "cat-exp");
    saveTxEntryMemoryCategory("expense", null);
    expect(loadTxEntryMemoryCategory("expense")).toBeNull();
    localStorage.setItem(VIEW_STATE_KEYS.txEntryMemoryExpenseMerchant, "123");
    expect(loadTxEntryMemoryMerchant("expense")).toBeNull();
  });
});

describe("view-state hideUninvestedInstruments（issue #2345：key 与读写助手，解析归标的浏览器）", () => {
  it("无记录时返回 null", () => {
    expect(getSavedHideUninvestedInstruments()).toBeNull();
  });

  it("saveHideUninvestedInstruments 写入 JSON，getSavedHideUninvestedInstruments 读回原始值", () => {
    saveHideUninvestedInstruments(true);
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideUninvestedInstruments)).toBe("true");
    expect(getSavedHideUninvestedInstruments()).toBe(true);
  });

  it("脏值原样透传（布尔偏好解析防御整体回默认关，归标的浏览器），损坏的 JSON 回退 null", () => {
    localStorage.setItem(VIEW_STATE_KEYS.hideUninvestedInstruments, '"yes"');
    expect(getSavedHideUninvestedInstruments()).toBe("yes");
    localStorage.setItem(VIEW_STATE_KEYS.hideUninvestedInstruments, "not-json{");
    expect(getSavedHideUninvestedInstruments()).toBeNull();
  });

  it("clearHideUninvestedInstruments 移除 key，回退无记录态", () => {
    saveHideUninvestedInstruments(true);
    clearHideUninvestedInstruments();
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideUninvestedInstruments)).toBeNull();
    expect(getSavedHideUninvestedInstruments()).toBeNull();
  });
});

describe("view-state transactionHiddenColumns（issue #2334：列显隐设备偏好）", () => {
  it("无记录时返回 null", () => {
    expect(getSavedTransactionHiddenColumns()).toBeNull();
  });

  it("save 写入 JSON，get 读回原始值", () => {
    saveTransactionHiddenColumns(["merchant_id"]);
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBe('["merchant_id"]');
    expect(getSavedTransactionHiddenColumns()).toEqual(["merchant_id"]);
  });

  it("脏值原样透传（解析防御归视图偏好 store），损坏的 JSON 回退 null", () => {
    localStorage.setItem(VIEW_STATE_KEYS.transactionHiddenColumns, '"merchant_id"');
    expect(getSavedTransactionHiddenColumns()).toBe("merchant_id");
    localStorage.setItem(VIEW_STATE_KEYS.transactionHiddenColumns, "not-json{");
    expect(getSavedTransactionHiddenColumns()).toBeNull();
  });

  it("clear 移除 key，回退无记录态", () => {
    saveTransactionHiddenColumns(["source"]);
    clearTransactionHiddenColumns();
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBeNull();
    expect(getSavedTransactionHiddenColumns()).toBeNull();
  });
});

describe("view-state lastCategoryFormSelection（issue #2300：key 与读写助手，解析归 useExpenseIncomeForm）", () => {
  it("无记录时返回 null", () => {
    expect(getSavedLastCategoryFormSelection()).toBeNull();
  });

  it("saveLastCategoryFormSelection 写入 JSON，getSavedLastCategoryFormSelection 读回", () => {
    const value = { expense: { accountId: "acc-1", categoryId: "cat-1" } };
    saveLastCategoryFormSelection(value);
    expect(localStorage.getItem(VIEW_STATE_KEYS.lastCategoryFormSelection)).toBe(
      JSON.stringify(value),
    );
    expect(getSavedLastCategoryFormSelection()).toEqual(value);
  });
});
