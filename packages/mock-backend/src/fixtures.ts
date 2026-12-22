import type {
  Account,
  Budget,
  Category,
  Currency,
  ExchangeRate,
  Holding,
  InstallmentPlan,
  Instrument,
  Insurer,
  Item,
  Loan,
  LoanOccurrence,
  MarketPrice,
  Merchant,
  PensionProfile,
  Policy,
  PortfolioTrendPoint,
  SavingsGoal,
  ScheduledTransaction,
  ScheduledTransactionOccurrence,
  ScheduledTransferPlan,
  SubscriptionPlan,
  Transaction,
} from "@ledger/types";
import type {
  MockAssetValuation,
  MockPhysicalAsset,
  MockPriceHistory,
  MockSecurityTxn,
} from "./state";

const T0 = "2026-12-15T09:24:00Z";

function refRow(device = "mock"): {
  updated_at: string;
  version: number;
  device_id: string;
  is_deleted: boolean;
} {
  return { updated_at: T0, version: 1, device_id: device, is_deleted: false };
}

export const fixtureCurrencies: Currency[] = [
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
  { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
];

const ACC = {
  cash: "mock-acc-cash",
  bank: "mock-acc-bank",
  bankWife: "mock-acc-bank-wife",
  ewallet: "mock-acc-ewallet",
  credit: "mock-acc-credit",
  invest: "mock-acc-invest",
  emergency: "mock-acc-goal-emergency",
  mortgage: "mock-acc-mortgage",
  loanPaidOffDebt: "mock-acc-loan-paid-off-debt",
} as const;

const CAT = {
  food: "mock-cat-food",
  breakfast: "mock-cat-food-breakfast",
  grocery: "mock-cat-food-grocery",
  transport: "mock-cat-transport",
  salary: "mock-cat-salary",
  bonus: "mock-cat-bonus",
  claim: "mock-cat-claim",
  shopping: "mock-cat-shopping",
  entertainment: "mock-cat-entertainment",
  housing: "mock-cat-housing",
  insurance: "mock-cat-insurance",
  education: "mock-cat-education",
  medical: "mock-cat-medical",
  family: "mock-cat-family",
} as const;

const MCH = {
  meituan: "mock-mch-meituan",
  jd: "mock-mch-jd",
  hema: "mock-mch-hema",
  yonghui: "mock-mch-yonghui",
  hongqi: "mock-mch-hongqi",
  eleme: "mock-mch-eleme",
  pdd: "mock-mch-pdd",
  didi: "mock-mch-didi",
  metro: "mock-mch-metro",
  telai: "mock-mch-telai",
  sgc: "mock-mch-sgc",
  cdgas: "mock-mch-cdgas",
  kindergarten: "mock-mch-kindergarten",
  tencentVideo: "mock-mch-tencentvideo",
} as const;

export const fixtureCategories: Category[] = [
  {
    id: CAT.food,
    name: "餐饮",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 0,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.breakfast,
    name: "早餐",
    kind: "expense",
    parent_id: CAT.food,
    icon: null,
    sort_order: 0,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.grocery,
    name: "食材",
    kind: "expense",
    parent_id: CAT.food,
    icon: null,
    sort_order: 1,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.transport,
    name: "交通",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 1,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.salary,
    name: "工资",
    kind: "income",
    parent_id: null,
    icon: null,
    sort_order: 2,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.bonus,
    name: "年终奖",
    kind: "income",
    parent_id: null,
    icon: null,
    sort_order: 3,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.claim,
    name: "理赔报销",
    kind: "income",
    parent_id: null,
    icon: null,
    sort_order: 4,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.shopping,
    name: "购物",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 3,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.entertainment,
    name: "娱乐",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 4,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.housing,
    name: "居住",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 5,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.insurance,
    name: "保险",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 6,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.education,
    name: "教育",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 7,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.medical,
    name: "医疗",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 8,
    created_at: T0,
    ...refRow(),
  },
  {
    id: CAT.family,
    name: "人情赡养",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 9,
    created_at: T0,
    ...refRow(),
  },
];

export const fixtureMerchants: Merchant[] = [
  { id: MCH.meituan, name: "美团外卖", ...refRow() },
  { id: MCH.jd, name: "京东", ...refRow() },
  { id: MCH.hema, name: "盒马鲜生", ...refRow() },
  { id: MCH.yonghui, name: "永辉超市", ...refRow() },
  { id: MCH.hongqi, name: "红旗连锁", ...refRow() },
  { id: MCH.eleme, name: "饿了么", ...refRow() },
  { id: MCH.pdd, name: "拼多多", ...refRow() },
  { id: MCH.didi, name: "滴滴出行", ...refRow() },
  { id: MCH.metro, name: "成都地铁", ...refRow() },
  { id: MCH.telai, name: "特来电", ...refRow() },
  { id: MCH.sgc, name: "国网成都供电", ...refRow() },
  { id: MCH.cdgas, name: "成都燃气", ...refRow() },
  { id: MCH.kindergarten, name: "锦江区蓓蕾幼儿园", ...refRow() },
  { id: MCH.tencentVideo, name: "腾讯视频", ...refRow() },
];

export const fixtureInsurers: Insurer[] = [
  { id: "mock-ins-picc", name: "中国人保", ...refRow() },
  { id: "mock-ins-pingan", name: "中国平安", ...refRow() },
  { id: "mock-ins-cpic", name: "中国太平洋保险", ...refRow() },
];

export const fixturePhysicalAssets: MockPhysicalAsset[] = [
  {
    id: "mock-pa-gold",
    name: "黄金首饰",
    purchase_date: "2025-06-15",
    purchase_price_cents: 120_000,
    purchase_currency_code: "CNY",
    status: "holding",
    disposal_date: null,
    disposal_price_cents: null,
    disposal_currency_code: null,
    created_at: "2025-06-15T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-pa-laptop",
    name: "笔记本电脑",
    purchase_date: "2024-03-01",
    purchase_price_cents: 549_900,
    purchase_currency_code: "CNY",
    status: "holding",
    disposal_date: null,
    disposal_price_cents: null,
    disposal_currency_code: null,
    created_at: "2024-03-01T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-pa-bike",
    name: "通勤自行车",
    purchase_date: "2024-04-10",
    purchase_price_cents: 320_000,
    purchase_currency_code: "CNY",
    status: "disposed",
    disposal_date: "2026-09-15",
    disposal_price_cents: 160_000,
    disposal_currency_code: "CNY",
    created_at: "2024-04-10T10:00:00Z",
    ...refRow(),
  },
];

export const fixtureAssetValuations: MockAssetValuation[] = [
  {
    id: "mock-pav-gold-1",
    asset_id: "mock-pa-gold",
    valuation_date: "2025-12-31",
    amount_cents: 138_000,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-gold-2",
    asset_id: "mock-pa-gold",
    valuation_date: "2026-11-08",
    amount_cents: 146_500,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-laptop-1",
    asset_id: "mock-pa-laptop",
    valuation_date: "2025-12-31",
    amount_cents: 390_000,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-bike-1",
    asset_id: "mock-pa-bike",
    valuation_date: "2025-12-31",
    amount_cents: 280_000,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-bike-2",
    asset_id: "mock-pa-bike",
    valuation_date: "2026-06-01",
    amount_cents: 250_000,
    currency_code: "CNY",
  },
];

export const fixtureSavingsGoals: SavingsGoal[] = [
  {
    id: "mock-goal-emergency",
    name: "应急基金",
    target_amount_cents: 7_200_000,
    deadline: null,
    status: "active",
    planned_monthly_cents: 150_000,
    archived_saved_cents: null,
    account_ids: [ACC.emergency],
    created_at: "2025-12-01T09:00:00Z",
    ...refRow(),
  },
];

export const fixtureScheduledPlans: ScheduledTransaction[] = [
  {
    id: "mock-sch-transfer",
    kind: "scheduled_transfer",
    status: "active",
    account_id: ACC.bank,
    category_id: null,
    amount_cents: 250_000,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 12,
    start_date: "2025-01-12",
    note: "每月定投",
    created_at: "2025-01-05T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-mortgage",
    kind: "scheduled_transfer",
    status: "active",
    account_id: ACC.bank,
    category_id: null,
    amount_cents: 485_000,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 20,
    start_date: "2021-08-20",
    note: "房贷月供",
    created_at: "2021-08-10T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-subscription",
    kind: "subscription",
    status: "active",
    account_id: ACC.ewallet,
    category_id: CAT.entertainment,
    amount_cents: 2_290,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 10,
    start_date: "2025-09-10",
    note: "腾讯视频会员",
    created_at: "2025-08-01T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-policy-sub",
    kind: "subscription",
    status: "active",
    account_id: ACC.bank,
    category_id: CAT.insurance,
    amount_cents: 680_000,
    currency_code: "CNY",
    recurrence_type: "yearly",
    recurrence_interval: 1,
    recurrence_day: 15,
    start_date: "2026-01-15",
    note: "重疾险年缴",
    created_at: "2025-12-20T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-installment",
    kind: "installment",
    status: "active",
    account_id: ACC.credit,
    category_id: CAT.shopping,
    amount_cents: 49_900,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 8,
    start_date: "2026-06-08",
    note: "智能手机分期",
    created_at: "2026-06-01T10:00:00Z",
    ...refRow(),
  },
];

export const fixtureItems: Item[] = [
  {
    id: "mock-item-stroller",
    name: "儿童推车",
    purchase_date: "2020-09-12",
    total_cost_cents: 180_000,
    currency_code: "CNY",
    cost_native_cents: 180_000,
    status: "disposed",
    disposal_date: "2025-06-20",
    residual_value_cents: 65_000,
    purchase_transaction_id: null,
    note: "孩子不坐了，出闲置",
    created_at: "2020-09-12T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-item-phone",
    name: "智能手机",
    purchase_date: "2025-11-08",
    total_cost_cents: 599_900,
    currency_code: "CNY",
    cost_native_cents: 599_900,
    status: "in_use",
    disposal_date: null,
    residual_value_cents: null,
    purchase_transaction_id: null,
    note: "128G",
    created_at: "2025-11-08T12:00:00Z",
    ...refRow(),
  },
];

export const fixtureInstallmentPlans: InstallmentPlan[] = [
  {
    scheduled_transaction_id: "mock-sch-installment",
    merchant_id: MCH.jd,
    total_amount_cents: 598_800,
    total_occurrences: 12,
  },
];

export const fixtureSubscriptionPlans: SubscriptionPlan[] = [
  {
    scheduled_transaction_id: "mock-sch-subscription",
    merchant_id: MCH.tencentVideo,
    policy_id: null,
  },
  {
    scheduled_transaction_id: "mock-sch-policy-sub",
    merchant_id: null,
    policy_id: "mock-policy-active",
  },
];

export const fixtureScheduledTransferPlans: ScheduledTransferPlan[] = [
  {
    scheduled_transaction_id: "mock-sch-transfer",
    to_account_id: ACC.invest,
    total_occurrences: null,
  },
  {
    scheduled_transaction_id: "mock-sch-mortgage",
    to_account_id: ACC.mortgage,
    total_occurrences: null,
  },
];

export const fixturePolicies: Policy[] = [
  {
    id: "mock-policy-active",
    insurer_id: "mock-ins-picc",
    policy_number: "PICC-2025-0066",
    product_name: "重大疾病保险",
    start_date: "2025-01-15",
    end_date: "2046-01-14",
    coverage_amount_cents: 30_000_000,
    coverage_currency_code: "CNY",
    note: "缴费期 20 年",
    created_at: "2025-01-15T09:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-policy-medical",
    insurer_id: "mock-ins-pingan",
    policy_number: "PA-2025-1188",
    product_name: "百万医疗险",
    start_date: "2025-07-01",
    end_date: "2027-06-30",
    coverage_amount_cents: 60_000_000_00,
    coverage_currency_code: "CNY",
    note: "保证续保 20 年",
    created_at: "2025-07-01T09:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-policy-car",
    insurer_id: "mock-ins-picc",
    policy_number: "PICC-2026-3310",
    product_name: "机动车综合商业保险",
    start_date: "2026-03-01",
    end_date: "2027-02-28",
    coverage_amount_cents: 30_000_000_00,
    coverage_currency_code: "CNY",
    note: "三者险 300 万",
    created_at: "2026-03-01T09:00:00Z",
    ...refRow(),
  },
];

export const fixturePolicyPendingCharges: Record<string, string[]> = {
  "mock-policy-active": ["2027-01-15"],
  "mock-policy-medical": ["2027-07-01"],
  "mock-policy-car": ["2027-03-01"],
};

export const fixtureSettings = {
  base_currency: "CNY",
  log_level: "info",
};

export const fixtureBudgets: Budget[] = [
  {
    id: "mock-bud-food-monthly",
    category_id: CAT.food,
    period: "monthly",
    amount_cents: 500_000,
    start_date: "2026-06-01",
    created_at: T0,
    ...refRow(),
  },
  {
    id: "mock-bud-edu-yearly",
    category_id: CAT.education,
    period: "yearly",
    amount_cents: 4_200_000,
    start_date: "2026-01-01",
    created_at: T0,
    ...refRow(),
  },
];

export const fixtureInstruments: Instrument[] = [
  {
    id: "mock-inst-fund",
    symbol: "000001",
    type: "fund",
    name: "华夏成长混合",
    currency_code: "CNY",
    market: "unknown",
    created_at: T0,
    source: "eastmoney",
    price_cents: 162,
    invested: true,
    price_channel: "fund_nav",
    ...refRow(),
  },
  {
    id: "mock-inst-hk",
    symbol: "00700",
    type: "stock",
    name: "腾讯控股",
    currency_code: "HKD",
    market: "hk",
    created_at: T0,
    source: "eastmoney",
    price_cents: 51_250,
    invested: true,
    price_channel: "quote",
    ...refRow(),
  },
  {
    id: "mock-inst-etf",
    symbol: "510500",
    type: "etf",
    name: "中证500ETF",
    currency_code: "CNY",
    market: "sh",
    created_at: T0,
    source: "eastmoney",
    price_cents: 186,
    invested: true,
    price_channel: "quote",
    ...refRow(),
  },
  {
    id: "mock-inst-div",
    symbol: "510880",
    type: "etf",
    name: "红利ETF",
    currency_code: "CNY",
    market: "sh",
    created_at: T0,
    source: "eastmoney",
    price_cents: 313,
    invested: true,
    price_channel: "quote",
    ...refRow(),
  },
];

export const fixtureExchangeRates: ExchangeRate[] = [
  {
    id: "mock-fx-cny-usd",
    base_code: "CNY",
    quote_code: "USD",
    rate: 0.1399,
    priced_at: "2026-12-12",
    source: "manual",
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
  {
    id: "mock-fx-usd-cny",
    base_code: "USD",
    quote_code: "CNY",
    rate: 7.148,
    priced_at: "2026-12-12",
    source: "ecb",
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
  {
    id: "mock-fx-cny-hkd",
    base_code: "CNY",
    quote_code: "HKD",
    rate: 1.087,
    priced_at: "2026-12-12",
    source: "manual",
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
  {
    id: "mock-fx-hkd-cny",
    base_code: "HKD",
    quote_code: "CNY",
    rate: 0.92,
    priced_at: "2026-12-12",
    source: "ecb",
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
];

export const fixtureMarketPrices: MarketPrice[] = [
  {
    id: "mock-mp-etf",
    instrument_id: "mock-inst-etf",
    price_cents: 186,
    currency_code: "CNY",
    priced_at: "2026-12-12",
    source: "eastmoney",
    created_at: T0,
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
  {
    id: "mock-mp-fund",
    instrument_id: "mock-inst-fund",
    price_cents: 162,
    currency_code: "CNY",
    priced_at: "2026-12-11",
    source: "eastmoney",
    created_at: T0,
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
  {
    id: "mock-mp-hk",
    instrument_id: "mock-inst-hk",
    price_cents: 51_250,
    currency_code: "HKD",
    priced_at: "2026-12-12",
    source: "eastmoney",
    created_at: T0,
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
  {
    id: "mock-mp-div",
    instrument_id: "mock-inst-div",
    price_cents: 313,
    currency_code: "CNY",
    priced_at: "2026-12-12",
    source: "eastmoney",
    created_at: T0,
    updated_at: T0,
    version: 1,
    device_id: "mock",
  },
];

export const fixturePriceHistory: MockPriceHistory[] = [];

export const fixtureHoldings: Holding[] = [
  {
    id: "mock-hld-etf",
    account_id: ACC.invest,
    instrument_id: "mock-inst-etf",
    quantity: 51200,
    cost_basis_cents: 8_864_000,
    cost_currency_code: "CNY",
    latest_price_cents: 186,
    latest_price_currency_code: "CNY",
    latest_nav_date: null,
    market_value_cents: 9_523_200,
    unrealized_pnl_cents: 659_200,
    native_market_value_cents: 9_523_200,
    native_unrealized_pnl_cents: 659_200,
    updated_at: T0,
  },
  {
    id: "mock-hld-fund",
    account_id: ACC.invest,
    instrument_id: "mock-inst-fund",
    quantity: 35800,
    cost_basis_cents: 5_226_800,
    cost_currency_code: "CNY",
    latest_price_cents: 162,
    latest_price_currency_code: "CNY",
    latest_nav_date: "2026-12-11",
    market_value_cents: 5_799_600,
    unrealized_pnl_cents: 572_800,
    native_market_value_cents: 5_799_600,
    native_unrealized_pnl_cents: 572_800,
    updated_at: T0,
  },
  {
    id: "mock-hld-div",
    account_id: ACC.invest,
    instrument_id: "mock-inst-div",
    quantity: 9600,
    cost_basis_cents: 2_890_000,
    cost_currency_code: "CNY",
    latest_price_cents: 313,
    latest_price_currency_code: "CNY",
    latest_nav_date: null,
    market_value_cents: 3_004_800,
    unrealized_pnl_cents: 114_800,
    native_market_value_cents: 3_004_800,
    native_unrealized_pnl_cents: 114_800,
    updated_at: T0,
  },
  {
    id: "mock-hld-hk",
    account_id: ACC.invest,
    instrument_id: "mock-inst-hk",
    quantity: 100,
    cost_basis_cents: 3_850_000,
    cost_currency_code: "HKD",
    latest_price_cents: 51_250,
    latest_price_currency_code: "HKD",
    latest_nav_date: null,
    market_value_cents: 5_125_000,
    unrealized_pnl_cents: 1_275_000,
    native_market_value_cents: 4_715_000,
    native_unrealized_pnl_cents: 1_173_000,
    updated_at: T0,
  },
];

export const fixturePortfolioTrendPoints: PortfolioTrendPoint[] = [
  { date: "2026-06-01", market_value_cents: 20_840_300 },
  { date: "2026-06-15", market_value_cents: 21_104_800 },
  { date: "2026-06-29", market_value_cents: 20_967_400 },
  { date: "2026-07-13", market_value_cents: 21_402_150 },
  { date: "2026-07-27", market_value_cents: 21_788_900 },
  { date: "2026-08-10", market_value_cents: 21_556_300 },
  { date: "2026-08-24", market_value_cents: 21_903_650 },
  { date: "2026-09-07", market_value_cents: 22_210_400 },
  { date: "2026-09-21", market_value_cents: 22_048_750 },
  { date: "2026-10-05", market_value_cents: 22_415_200 },
  { date: "2026-10-19", market_value_cents: 22_689_300 },
  { date: "2026-11-02", market_value_cents: 22_504_600 },
  { date: "2026-11-16", market_value_cents: 22_812_450 },
  { date: "2026-11-30", market_value_cents: 22_940_100 },
  { date: "2026-12-14", market_value_cents: 23_042_600 },
];

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = mulberry32(20261215);
const ri = (min: number, max: number): number => Math.round(min + rng() * (max - min));
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
const pad2 = (n: number): string => String(n).padStart(2, "0");
const dateOf = (y: number, m: number, d: number): string => `${y}-${pad2(m)}-${pad2(d)}`;
const weekday = (y: number, m: number, d: number): number =>
  new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const isWeekend = (y: number, m: number, d: number): boolean =>
  weekday(y, m, d) === 0 || weekday(y, m, d) === 6;
const timeOf = (): string => `${pad2(ri(7, 22))}:${pad2(ri(0, 59))}:${pad2(ri(0, 59))}Z`;

type TxnDraft = Partial<Transaction> & {
  kind: Transaction["kind"];
  amount_cents: number;
  account_id: string;
  date: string;
};

const builtTxns: Transaction[] = [];
const builtSecurityTxns: MockSecurityTxn[] = [];
let txnIdCounter = 0;

function addTxn(draft: TxnDraft): Transaction {
  txnIdCounter += 1;
  const id = `mock-txn-${String(txnIdCounter).padStart(3, "0")}`;
  const txn: Transaction = {
    currency_code: "CNY",
    amount_native_cents: draft.amount_cents,
    fx_rate_used: null,
    fx_rate_source: null,
    to_account_id: null,
    funding_account_id: null,
    category_id: null,
    merchant_id: null,
    policy_id: null,
    loan_id: null,
    source: null,
    convert: null,
    refund_of_transaction_id: null,
    fundings: [],
    purchases: [],
    source_order_no: null,
    note: null,
    ...draft,
    created_at: `${draft.date}T${timeOf()}`,
    id,
    ...refRow(),
  };
  builtTxns.push(txn);
  return txn;
}

const occTxnIds = {
  transfer: [] as string[],
  mortgage: [] as string[],
  subscription: [] as string[],
  installment: [] as string[],
  policySub: "",
};

let refundCandidateId: string | null = null;

function buildAnchors(): void {
  addTxn({
    kind: "expense",
    amount_cents: 680_000,
    account_id: ACC.bank,
    category_id: CAT.insurance,
    policy_id: "mock-policy-active",
    note: "重疾险年缴",
    date: "2026-01-15",
  });
  occTxnIds.policySub = builtTxns[builtTxns.length - 1].id;
  addTxn({
    kind: "income",
    amount_cents: 2_480_036,
    account_id: ACC.bank,
    category_id: CAT.bonus,
    note: "年终奖",
    date: "2026-01-30",
  });
  addTxn({
    kind: "income",
    amount_cents: 1_320_048,
    account_id: ACC.bankWife,
    category_id: CAT.bonus,
    note: "年终奖",
    date: "2026-01-30",
  });
  const carPolicyTxn = addTxn({
    kind: "expense",
    amount_cents: 461_200,
    account_id: ACC.bank,
    category_id: CAT.insurance,
    policy_id: "mock-policy-car",
    note: "车险续保",
    date: "2026-03-10",
  });
  addTxn({
    kind: "refund",
    amount_cents: 32_000,
    account_id: ACC.bank,
    category_id: CAT.insurance,
    refund_of_transaction_id: carPolicyTxn.id,
    note: "车险退保差价",
    date: "2026-03-18",
  });
}

const HIS_SALARIES = [1_103_482, 1_102_917, 1_105_120, 1_098_743, 1_103_482, 1_103_865, 1_103_482];
const WIFE_SALARIES = [702_418, 698_765, 705_120, 701_286, 704_903, 699_540, 702_418];
const BUY_PLANS = [
  { qty: 1340, price: 187 },
  { qty: 1385, price: 181 },
  { qty: 1410, price: 178 },
  { qty: 1360, price: 184 },
  { qty: 1445, price: 173 },
  { qty: 1390, price: 180 },
  { qty: 1330, price: 188 },
];

const GROCERY_NOTES = ["本周食材", "牛奶鸡蛋补给", "蔬菜水果", "米面油", "肉菜采购", "周末囤货"];
const SMALL_NOTES = ["牛奶面包", "顺路买点东西", "水果", "豆腐青菜"];
const TAKEOUT_NOTES = ["午餐外卖", "晚餐外卖", "加班餐", "周末懒得做饭"];
const BREAKFAST_NOTES = ["早餐", "豆浆包子", "煎饼果子", "小区门口面条"];

function rnDay(maxDay: number): number {
  return ri(1, maxDay);
}

function buildMonth(mIdx: number, month: number, maxDay: number): void {
  const y = 2026;
  const paidThrough15 = month === 12;
  const salaryH = addTxn({
    kind: "income",
    amount_cents: HIS_SALARIES[mIdx],
    account_id: ACC.bank,
    category_id: CAT.salary,
    note: "工资",
    date: dateOf(y, month, 10),
  });
  void salaryH;
  addTxn({
    kind: "income",
    amount_cents: WIFE_SALARIES[mIdx],
    account_id: ACC.bankWife,
    category_id: CAT.salary,
    note: "工资",
    date: dateOf(y, month, 12),
  });
  addTxn({
    kind: "transfer",
    amount_cents: 300_000,
    account_id: ACC.bank,
    to_account_id: ACC.ewallet,
    note: "转支付钱包",
    date: dateOf(y, month, 2),
  });
  addTxn({
    kind: "transfer",
    amount_cents: 200_000,
    account_id: ACC.bankWife,
    to_account_id: ACC.ewallet,
    note: "转支付钱包",
    date: dateOf(y, month, 5),
  });
  const trf = addTxn({
    kind: "transfer",
    amount_cents: 250_000,
    account_id: ACC.bank,
    to_account_id: ACC.invest,
    note: "定投转账",
    date: dateOf(y, month, 12),
  });
  occTxnIds.transfer.push(trf.id);
  const buy = BUY_PLANS[mIdx];
  const buyAmount = buy.qty * buy.price + 500;
  const buyTxn = addTxn({
    kind: "buy",
    amount_cents: buyAmount,
    account_id: ACC.invest,
    funding_account_id: ACC.invest,
    note: "定投买入中证500ETF",
    date: dateOf(y, month, 12),
  });
  builtSecurityTxns.push({
    transaction_id: buyTxn.id,
    instrument_id: "mock-inst-etf",
    action: "buy",
    quantity: buy.qty,
    price_cents: buy.price,
    fee_cents: 500,
    to_instrument_id: null,
    to_quantity: null,
    out_amount_cents: null,
    in_amount_cents: null,
  });
  addTxn({
    kind: "transfer",
    amount_cents: 150_000,
    account_id: ACC.bank,
    to_account_id: ACC.emergency,
    note: "应急基金转存",
    date: dateOf(y, month, 13),
  });
  if (!paidThrough15) {
    const mg = addTxn({
      kind: "transfer",
      amount_cents: 485_000,
      account_id: ACC.bank,
      to_account_id: ACC.mortgage,
      note: "房贷月供",
      date: dateOf(y, month, 20),
    });
    occTxnIds.mortgage.push(mg.id);
  }
  addTxn({
    kind: "expense",
    amount_cents: ri(259_000, 264_500),
    account_id: ACC.bankWife,
    category_id: CAT.education,
    merchant_id: MCH.kindergarten,
    note: "保教费+伙食费",
    date: dateOf(y, month, 1),
  });
  if (maxDay >= 8) {
    addTxn({
      kind: "expense",
      amount_cents: ri(79_000, 85_000),
      account_id: ACC.bank,
      category_id: CAT.education,
      note: "画画班学费",
      date: dateOf(y, month, 8),
    });
  }
  addTxn({
    kind: "expense",
    amount_cents: 48_000,
    account_id: ACC.bank,
    category_id: CAT.housing,
    note: "物业费",
    date: dateOf(y, month, 3),
  });
  addTxn({
    kind: "expense",
    amount_cents: 12_900,
    account_id: ACC.bank,
    category_id: CAT.housing,
    note: "宽带费",
    date: dateOf(y, month, 6),
  });
  addTxn({
    kind: "expense",
    amount_cents: ri(8500, 16_500),
    account_id: ACC.bank,
    category_id: CAT.housing,
    merchant_id: MCH.cdgas,
    note: "燃气费",
    date: dateOf(y, month, 9),
  });
  if (maxDay >= 11) {
    addTxn({
      kind: "expense",
      amount_cents: ri(5500, 10_500),
      account_id: ACC.bank,
      category_id: CAT.housing,
      note: "水费",
      date: dateOf(y, month, 11),
    });
  }
  if (maxDay >= 14) {
    addTxn({
      kind: "expense",
      amount_cents: ri(17_000, 34_000),
      account_id: ACC.bank,
      category_id: CAT.housing,
      merchant_id: MCH.sgc,
      note: "电费",
      date: dateOf(y, month, 14),
    });
  }
  addTxn({
    kind: "expense",
    amount_cents: 12_000,
    account_id: ACC.bank,
    category_id: CAT.transport,
    note: "停车费",
    date: dateOf(y, month, 1),
  });
  const sub = addTxn({
    kind: "expense",
    amount_cents: 2_290,
    account_id: ACC.ewallet,
    category_id: CAT.entertainment,
    merchant_id: MCH.tencentVideo,
    note: "腾讯视频会员",
    date: dateOf(y, month, 10),
  });
  occTxnIds.subscription.push(sub.id);
  const inst = addTxn({
    kind: "expense",
    amount_cents: 49_900,
    account_id: ACC.credit,
    category_id: CAT.shopping,
    merchant_id: MCH.jd,
    note: "智能手机分期",
    date: dateOf(y, month, 8),
  });
  occTxnIds.installment.push(inst.id);
  if (maxDay >= 15) {
    addTxn({
      kind: "expense",
      amount_cents: ri(58_000, 64_000),
      account_id: ACC.bank,
      category_id: CAT.family,
      note: "给爸妈生活费",
      date: dateOf(y, month, 15),
    });
  }

  const groceryTrips = paidThrough15 ? 4 : 8;
  for (let i = 0; i < groceryTrips; i += 1) {
    const d = rnDay(maxDay);
    const weekendBoost = isWeekend(y, month, d) ? 1.25 : 1;
    const merchant = pick([MCH.hema, MCH.hema, MCH.yonghui, MCH.yonghui, MCH.hongqi] as const);
    addTxn({
      kind: "expense",
      amount_cents: Math.round(ri(21_000, 46_000) * weekendBoost),
      account_id: rng() < 0.8 ? ACC.ewallet : ACC.bankWife,
      category_id: CAT.grocery,
      merchant_id: merchant,
      note: pick(GROCERY_NOTES),
      date: dateOf(y, month, d),
    });
  }
  const smallRuns = paidThrough15 ? 3 : 6;
  for (let i = 0; i < smallRuns; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(1800, 9000),
      account_id: ACC.ewallet,
      category_id: CAT.grocery,
      merchant_id: MCH.hongqi,
      note: pick(SMALL_NOTES),
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  const takeouts = paidThrough15 ? 6 : 12;
  for (let i = 0; i < takeouts; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(2100, 4800),
      account_id: ACC.ewallet,
      category_id: CAT.food,
      merchant_id: rng() < 0.6 ? MCH.meituan : MCH.eleme,
      note: pick(TAKEOUT_NOTES),
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  const breakfasts = paidThrough15 ? 6 : 12;
  for (let i = 0; i < breakfasts; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(700, 1900),
      account_id: ACC.cash,
      category_id: CAT.breakfast,
      note: pick(BREAKFAST_NOTES),
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  const dinings = paidThrough15 ? 1 : 3;
  for (let i = 0; i < dinings; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(18_000, 46_000),
      account_id: rng() < 0.5 ? ACC.ewallet : ACC.bank,
      category_id: CAT.food,
      note: pick(["带娃外出吃饭", "家庭聚餐", "朋友小聚"] as const),
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  const metros = paidThrough15 ? 8 : 16;
  for (let i = 0; i < metros; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(500, 1500),
      account_id: ACC.ewallet,
      category_id: CAT.transport,
      merchant_id: MCH.metro,
      note: "地铁",
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  const didis = paidThrough15 ? 2 : 5;
  for (let i = 0; i < didis; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(1600, 6800),
      account_id: ACC.ewallet,
      category_id: CAT.transport,
      merchant_id: MCH.didi,
      note: "打车",
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  const charges = paidThrough15 ? 1 : 2;
  for (let i = 0; i < charges; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(8500, 16_500),
      account_id: ACC.ewallet,
      category_id: CAT.transport,
      merchant_id: MCH.telai,
      note: "快充",
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  const jdCount = paidThrough15 ? 2 : 3;
  for (let i = 0; i < jdCount; i += 1) {
    const r = rng();
    const acct = r < 0.3 ? ACC.credit : r < 0.65 ? ACC.bankWife : ACC.ewallet;
    const t = addTxn({
      kind: "expense",
      amount_cents: ri(6000, 38_000),
      account_id: acct,
      category_id: CAT.shopping,
      merchant_id: MCH.jd,
      note: pick(["京东下单", "换季日用品", "孩子绘本", "家里小物"] as const),
      date: dateOf(y, month, rnDay(maxDay)),
    });
    if (month === 11 && refundCandidateId === null && acct === ACC.ewallet)
      refundCandidateId = t.id;
  }
  const pddCount = paidThrough15 ? 3 : 5;
  for (let i = 0; i < pddCount; i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(1200, 12_000),
      account_id: rng() < 0.25 ? ACC.credit : ACC.ewallet,
      category_id: CAT.shopping,
      merchant_id: MCH.pdd,
      note: pick(["袜子毛巾", "收纳用品", "家居小物"] as const),
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  for (let i = 0; i < (paidThrough15 ? 1 : 3); i += 1) {
    addTxn({
      kind: "expense",
      amount_cents: ri(2000, 8000),
      account_id: ACC.ewallet,
      category_id: CAT.shopping,
      merchant_id: MCH.hongqi,
      note: "日用品",
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  if (!paidThrough15) {
    addTxn({
      kind: "expense",
      amount_cents: ri(18_000, 58_000),
      account_id: rng() < 0.5 ? ACC.bankWife : ACC.credit,
      category_id: CAT.shopping,
      note: "换季衣物",
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  addTxn({
    kind: "expense",
    amount_cents: ri(7000, 14_000),
    account_id: ACC.ewallet,
    category_id: CAT.entertainment,
    note: "电影票",
    date: dateOf(y, month, rnDay(maxDay)),
  });
  if (rng() < 0.6) {
    addTxn({
      kind: "expense",
      amount_cents: ri(1800, 6800),
      account_id: ACC.ewallet,
      category_id: CAT.entertainment,
      note: "游戏充值",
      date: dateOf(y, month, rnDay(maxDay)),
    });
  }
  addTxn({
    kind: "expense",
    amount_cents: ri(3000, 18_000),
    account_id: ACC.ewallet,
    category_id: CAT.medical,
    merchant_id: MCH.hongqi,
    note: "药房买药",
    date: dateOf(y, month, rnDay(maxDay)),
  });

  if (month === 7) {
    addTxn({
      kind: "expense",
      amount_cents: 184_600,
      account_id: ACC.bank,
      category_id: CAT.insurance,
      policy_id: "mock-policy-medical",
      note: "百万医疗续保",
      date: "2026-07-01",
    });
  }
  if (month === 8) {
    const sellTxn = addTxn({
      kind: "convert",
      amount_cents: 1_000_600,
      account_id: ACC.invest,
      convert: {
        to_instrument_id: "mock-inst-etf",
        to_symbol: "510500",
        to_quantity: 5400,
        out_amount_cents: 1_000_600,
        in_amount_cents: 995_000,
      },
      note: "混合基金转ETF再平衡",
      date: "2026-08-22",
    });
    builtSecurityTxns.push({
      transaction_id: sellTxn.id,
      instrument_id: "mock-inst-fund",
      action: "convert",
      quantity: 6200,
      price_cents: null,
      fee_cents: 100,
      to_instrument_id: "mock-inst-etf",
      to_quantity: 5400,
      out_amount_cents: 1_000_600,
      in_amount_cents: 995_000,
    });
  }
  if (month === 9) {
    addTxn({
      kind: "expense",
      amount_cents: 280_000,
      account_id: ACC.bank,
      category_id: CAT.family,
      note: "中秋给爸妈的红包",
      date: "2026-09-24",
    });
    addTxn({
      kind: "expense",
      amount_cents: ri(20_000, 28_000),
      account_id: ACC.bankWife,
      category_id: CAT.medical,
      note: "儿童就诊",
      date: "2026-09-18",
    });
    const sell = addTxn({
      kind: "sell",
      amount_cents: 1_237_600,
      account_id: ACC.invest,
      funding_account_id: ACC.bank,
      note: "再平衡赎回混合基金",
      date: "2026-09-18",
    });
    builtSecurityTxns.push({
      transaction_id: sell.id,
      instrument_id: "mock-inst-fund",
      action: "sell",
      quantity: 7600,
      price_cents: 163,
      fee_cents: 1200,
      to_instrument_id: null,
      to_quantity: null,
      out_amount_cents: null,
      in_amount_cents: null,
    });
  }
  if (month === 10) {
    addTxn({
      kind: "expense",
      amount_cents: 180_000,
      account_id: ACC.bank,
      category_id: CAT.family,
      note: "重阳给爸妈的红包",
      date: "2026-10-18",
    });
    const div = addTxn({
      kind: "dividend",
      amount_cents: 128_640,
      account_id: ACC.invest,
      note: "红利ETF分红到账",
      date: "2026-10-28",
    });
    builtSecurityTxns.push({
      transaction_id: div.id,
      instrument_id: "mock-inst-div",
      action: "dividend",
      quantity: null,
      price_cents: null,
      fee_cents: 0,
      to_instrument_id: null,
      to_quantity: null,
      out_amount_cents: null,
      in_amount_cents: null,
    });
    addTxn({
      kind: "income",
      amount_cents: 234_785,
      account_id: ACC.bankWife,
      category_id: CAT.claim,
      policy_id: "mock-policy-medical",
      note: "医疗报销到账",
      date: "2026-10-20",
    });
  }
  if (month === 11) {
    addTxn({
      kind: "expense",
      amount_cents: 129_900,
      account_id: ACC.credit,
      category_id: CAT.shopping,
      merchant_id: MCH.jd,
      note: "换洗衣机",
      date: "2026-11-18",
    });
    if (refundCandidateId !== null) {
      addTxn({
        kind: "refund",
        amount_cents: 12_900,
        account_id: ACC.ewallet,
        category_id: CAT.shopping,
        merchant_id: MCH.jd,
        refund_of_transaction_id: refundCandidateId,
        note: "退货退款",
        date: "2026-11-05",
      });
    }
  }
}

function buildCreditRepayments(): void {
  const creditExpenses = builtTxns.filter(
    (t) => t.kind === "expense" && t.account_id === ACC.credit && !t.is_deleted,
  );
  for (let month = 7; month <= 11; month += 1) {
    const start = dateOf(2026, month - 1, 6);
    const end = dateOf(2026, month, 5);
    const amount = creditExpenses
      .filter((t) => t.date >= start && t.date <= end)
      .reduce((sum, t) => sum + t.amount_cents, 0);
    if (amount <= 0) continue;
    addTxn({
      kind: "transfer",
      amount_cents: amount,
      account_id: ACC.bank,
      to_account_id: ACC.credit,
      note: "信用卡还款",
      date: dateOf(2026, month, 25),
    });
  }
}

buildAnchors();
for (let i = 0; i < 6; i += 1) buildMonth(i, 6 + i, 28);
buildMonth(6, 12, 15);
buildCreditRepayments();

export const fixtureTransactions: Transaction[] = builtTxns;
export const fixtureSecurityTxns: MockSecurityTxn[] = builtSecurityTxns;

function netFlowCents(accountId: string): number {
  let sum = 0;
  for (const t of builtTxns) {
    switch (t.kind) {
      case "expense":
        if (t.account_id === accountId) sum -= t.amount_cents;
        break;
      case "income":
        if (t.account_id === accountId) sum += t.amount_cents;
        break;
      case "transfer":
        if (t.account_id === accountId) sum -= t.amount_cents;
        if (t.to_account_id === accountId) sum += t.amount_cents;
        break;
      case "refund":
        if (t.account_id === accountId) sum += t.amount_cents;
        break;
      case "buy":
        if ((t.funding_account_id ?? t.account_id) === accountId) sum -= t.amount_cents;
        break;
      case "sell":
      case "dividend":
        if ((t.funding_account_id ?? t.account_id) === accountId) sum += t.amount_cents;
        break;
      case "convert":
      case "split":
        break;
    }
  }
  return sum;
}

function accountRow(
  fields: {
    id: string;
    name: string;
    type: Account["type"];
    currency_code: string;
    credit_limit_cents?: number;
    statement_day?: number;
    due_day?: number;
    created_at?: string;
    is_archived?: boolean;
  },
  targetDec15Cents: number,
): Account {
  const initial = targetDec15Cents - netFlowCents(fields.id);
  return {
    id: fields.id,
    name: fields.name,
    type: fields.type,
    currency_code: fields.currency_code,
    credit_limit_cents: fields.credit_limit_cents,
    statement_day: fields.statement_day,
    due_day: fields.due_day,
    initial_balance_cents: fields.id === ACC.credit ? 0 : initial,
    created_at: fields.created_at ?? "2026-06-01T09:00:00Z",
    is_hidden: false,
    is_archived: fields.is_archived ?? false,
    ...refRow(),
  };
}

export const fixtureAccounts: Account[] = [
  accountRow({ id: ACC.cash, name: "现金钱包", type: "cash", currency_code: "CNY" }, 38_640),
  accountRow({ id: ACC.bank, name: "工资卡", type: "bank", currency_code: "CNY" }, 2_641_837),
  accountRow(
    { id: ACC.bankWife, name: "妻子工资卡", type: "bank", currency_code: "CNY" },
    4_120_863,
  ),
  accountRow({ id: "mock-acc-usd", name: "美元活期", type: "bank", currency_code: "USD" }, 200_000),
  accountRow(
    {
      id: "mock-acc-bank-old",
      name: "旧储蓄卡",
      type: "bank",
      currency_code: "CNY",
      is_archived: true,
    },
    150_000,
  ),
  accountRow({ id: ACC.ewallet, name: "支付钱包", type: "ewallet", currency_code: "CNY" }, 324_863),
  accountRow(
    {
      id: ACC.credit,
      name: "信用卡",
      type: "credit",
      currency_code: "CNY",
      credit_limit_cents: 3_000_000,
      statement_day: 5,
      due_day: 25,
    },
    0,
  ),
  accountRow(
    { id: ACC.invest, name: "券商账户", type: "investment", currency_code: "CNY" },
    374_219,
  ),
  accountRow(
    { id: "mock-acc-receivable", name: "借给朋友", type: "receivable", currency_code: "CNY" },
    300_000,
  ),
  accountRow(
    { id: ACC.emergency, name: "应急基金", type: "other", currency_code: "CNY" },
    5_120_746,
  ),
  accountRow(
    {
      id: ACC.mortgage,
      name: "房贷",
      type: "debt",
      currency_code: "CNY",
      created_at: "2026-05-31T09:00:00Z",
    },
    -102_000_000,
  ),
  accountRow(
    {
      id: ACC.loanPaidOffDebt,
      name: "旧车贷债务",
      type: "debt",
      currency_code: "CNY",
      created_at: "2026-05-31T09:00:00Z",
    },
    0,
  ),
];

function occRow(
  id: string,
  scheduled_transaction_id: string,
  scheduled_date: string,
  status: "pending" | "completed",
  transaction_id: string | null,
  amount_cents: number,
): ScheduledTransactionOccurrence {
  return {
    id,
    scheduled_transaction_id,
    scheduled_date,
    status,
    transaction_id,
    amount_cents,
    created_at: T0,
    ...refRow(),
  };
}

export const fixtureScheduledOccurrences: ScheduledTransactionOccurrence[] = [
  ...occTxnIds.transfer.map((txnId, i) =>
    occRow(
      `mock-sch-occ-trf-${i + 1}`,
      "mock-sch-transfer",
      dateOf(2026, 6 + i, 12),
      "completed",
      txnId,
      250_000,
    ),
  ),
  occRow("mock-sch-occ-trf-8", "mock-sch-transfer", "2027-01-12", "pending", null, 250_000),
  ...occTxnIds.mortgage.map((txnId, i) =>
    occRow(
      `mock-sch-occ-mtg-${i + 1}`,
      "mock-sch-mortgage",
      dateOf(2026, 6 + i, 20),
      "completed",
      txnId,
      485_000,
    ),
  ),
  occRow("mock-sch-occ-mtg-7", "mock-sch-mortgage", "2026-12-20", "pending", null, 485_000),
  occRow("mock-sch-occ-mtg-8", "mock-sch-mortgage", "2027-01-20", "pending", null, 485_000),
  ...occTxnIds.subscription.map((txnId, i) =>
    occRow(
      `mock-sch-occ-sub-${i + 1}`,
      "mock-sch-subscription",
      dateOf(2026, 6 + i, 10),
      "completed",
      txnId,
      2_290,
    ),
  ),
  occRow("mock-sch-occ-sub-8", "mock-sch-subscription", "2027-01-10", "pending", null, 2_290),
  occRow(
    "mock-sch-occ-pol-1",
    "mock-sch-policy-sub",
    "2026-01-15",
    "completed",
    occTxnIds.policySub,
    680_000,
  ),
  occRow("mock-sch-occ-pol-2", "mock-sch-policy-sub", "2027-01-15", "pending", null, 680_000),
  ...occTxnIds.installment.map((txnId, i) =>
    occRow(
      `mock-sch-occ-inst-${i + 1}`,
      "mock-sch-installment",
      dateOf(2026, 6 + i, 8),
      "completed",
      txnId,
      49_900,
    ),
  ),
  ...[1, 2, 3, 4, 5].map((m) =>
    occRow(
      `mock-sch-occ-inst-p-${m}`,
      "mock-sch-installment",
      dateOf(2027, m, 8),
      "pending",
      null,
      49_900,
    ),
  ),
];

export const fixturePensionProfile: PensionProfile = {
  birth_year_month: "1990-06",
  category: "male",
  contributed_months: 144,
  personal_account_balance_cents: 6_700_000,
  current_contribution_base_cents: 1_080_000,
  local_avg_wage_cents: 1_050_000,
  city_code: null,
  employment_end_year_month: null,
  flexible_contribution_index: null,
  retirement_age_override: null,
  wage_growth_rate: 0.04,
  base_growth_rate: 0.04,
  account_interest_rate: 0.03,
  historical_avg_index: null,
  inflation_rate: 0.025,
  life_expectancy_age: 85,
  post_retirement_return_rate: 0.02,
  personal_savings_enabled: true,
  personal_savings_source: "bound",
  personal_savings_manual_balance_cents: 0,
  personal_savings_monthly_contribution_cents: 0,
  personal_savings_pre_return_rate: 0.05,
  bound_goal_ids: ["mock-goal-emergency"],
  legacy_bound_account_ids: [],
  monthly_contribution_override_cents: null,
  pre_retirement_monthly_expense_cents: 1_150_000,
  version: 1,
  device_id: "mock",
  created_at: T0,
  updated_at: T0,
};

function loanOccRow(
  id: string,
  loanId: string,
  periodNumber: number,
  dueDate: string,
  plannedPrincipalCents: number,
  plannedInterestCents: number,
  status: LoanOccurrence["status"] = "pending",
): LoanOccurrence {
  return {
    id,
    loan_id: loanId,
    period_number: periodNumber,
    due_date: dueDate,
    planned_payment_cents: plannedPrincipalCents + plannedInterestCents,
    planned_principal_cents: plannedPrincipalCents,
    planned_interest_cents: plannedInterestCents,
    actual_payment_cents: status === "paid" ? plannedPrincipalCents + plannedInterestCents : null,
    actual_interest_cents: status === "paid" ? plannedInterestCents : null,
    status,
    payment_tx_id: null,
    interest_tx_id: null,
    idempotency_key: `mock-loan-occ-key-${id}`,
    created_at: T0,
    ...refRow(),
  };
}

export const fixtureLoans: Loan[] = [
  {
    id: "mock-loan-mortgage",
    name: "房贷",
    debt_account_id: ACC.mortgage,
    default_payment_account_id: ACC.bank,
    interest_category_id: CAT.housing,
    repayment_method: "equal_payment",
    initial_principal_cents: 102_000_000,
    annual_rate_bps: 310,
    total_periods: 12,
    repayment_day: 20,
    first_repayment_date: "2027-01-20",
    status: "active",
    created_at: T0,
    ...refRow(),
  },
  {
    id: "mock-loan-paid-off",
    name: "旧车贷",
    debt_account_id: ACC.loanPaidOffDebt,
    default_payment_account_id: ACC.bank,
    interest_category_id: CAT.housing,
    repayment_method: "equal_principal",
    initial_principal_cents: 3_600_000,
    annual_rate_bps: 480,
    total_periods: 3,
    repayment_day: 15,
    first_repayment_date: "2026-10-15",
    status: "paid_off",
    created_at: T0,
    ...refRow(),
  },
];

export const fixtureLoanOccurrences: LoanOccurrence[] = [
  ...Array.from({ length: 12 }, (_, i) =>
    loanOccRow(
      `mock-loan-occ-${i + 1}`,
      "mock-loan-mortgage",
      i + 1,
      dateOf(2027, i + 1, 20),
      8_500_000,
      263_500 - i * 9_000,
    ),
  ),
  ...Array.from({ length: 3 }, (_, i) =>
    loanOccRow(
      `mock-loan-paid-occ-${i + 1}`,
      "mock-loan-paid-off",
      i + 1,
      dateOf(2026, i + 10, 15),
      1_200_000,
      12_000 - i * 3_000,
      "paid",
    ),
  ),
];

export const fixtureLoanRateChanges: import("@ledger/types").LoanRateChange[] = [];

export const fixtureLoanPrepayments: import("@ledger/types").LoanPrepayment[] = [];
