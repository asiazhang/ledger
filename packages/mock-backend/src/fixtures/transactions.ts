import type { Transaction } from "@ledger/types";
import type { MockSecurityTxn } from "../state";
import { ACC, CAT, MCH, dateOf, pad2, refRow } from "./shared";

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

export const occTxnIds = {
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
