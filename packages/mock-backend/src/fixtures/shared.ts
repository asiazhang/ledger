export const T0 = "2026-12-15T09:24:00Z";

export function refRow(device = "mock"): {
  updated_at: string;
  version: number;
  device_id: string;
  is_deleted: boolean;
} {
  return { updated_at: T0, version: 1, device_id: device, is_deleted: false };
}

export const pad2 = (n: number): string => String(n).padStart(2, "0");
export const dateOf = (y: number, m: number, d: number): string => `${y}-${pad2(m)}-${pad2(d)}`;

export const ACC = {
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

export const CAT = {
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

export const MCH = {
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
