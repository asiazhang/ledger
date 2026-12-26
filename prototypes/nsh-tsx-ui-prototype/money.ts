// Integer-cent money helpers aligned with packages/money semantics.

export function formatCentsDisplay(cents: number, symbol = "¥"): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  const yuanStr = yuan.toLocaleString("zh-CN");
  const fenStr = fen === 0 ? "" : `.${String(fen).padStart(2, "0").replace(/0+$/, "")}`;
  return `${neg ? "-" : ""}${symbol}${yuanStr}${fenStr}`;
}

export function formatCentsFixed(cents: number, symbol = "¥"): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const yuan = Math.floor(abs / 100);
  const fen = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}${symbol}${yuan.toLocaleString("zh-CN")}.${fen}`;
}

export function centsToInputText(cents: number | null): string {
  if (cents === null) return "";
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const yuan = Math.floor(abs / 100);
  const fen = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}${yuan}.${fen}`;
}

export interface MoneyParseResult {
  ok: boolean;
  cents: number | null;
  error?: string;
}

/** Parses user-typed yuan text (allows optional commas, ¥ prefix, up to 2 decimal places) into exact integer cents without float drift. */
export function parseYuanToCents(
  raw: string,
  options?: { minCents?: number; maxCents?: number; allowNegative?: boolean; required?: boolean },
): MoneyParseResult {
  const cleaned = raw.trim().replace(/^[¥￥]/, "").replace(/,/g, "").trim();
  if (cleaned === "") {
    if (options?.required) return { ok: false, cents: null, error: "请输入金额" };
    return { ok: true, cents: null };
  }
  const match = /^(-?)(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) {
    return { ok: false, cents: null, error: "金额格式无效（例如 128.50）" };
  }
  const sign = match[1] === "-" ? -1 : 1;
  if (sign < 0 && !options?.allowNegative) {
    return { ok: false, cents: null, error: "金额不能为负数" };
  }
  const whole = match[2];
  const frac = match[3] ?? "";
  if (frac.length > 2) {
    return { ok: false, cents: null, error: "最多保留 2 位小数（分）" };
  }
  const paddedFrac = frac.padEnd(2, "0");
  const absCents = Number(whole) * 100 + Number(paddedFrac);
  if (!Number.isSafeInteger(absCents)) {
    return { ok: false, cents: null, error: "金额超出安全整数范围" };
  }
  const cents = absCents === 0 ? 0 : sign * absCents;
  if (options?.minCents !== undefined && cents < options.minCents) {
    return { ok: false, cents, error: `金额不能小于 ${formatCentsDisplay(options.minCents)}` };
  }
  if (options?.maxCents !== undefined && cents > options.maxCents) {
    return { ok: false, cents, error: `金额不能大于 ${formatCentsDisplay(options.maxCents)}` };
  }
  return { ok: true, cents };
}
