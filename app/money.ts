import { locale as deviceLocale, signal } from "nsh";
import type { Currency } from "./types";

export const AMOUNT_PRIVACY_MASK = "••••";
export const PRICE_UNITS_PER_FEN = 100;
export const PRICE_UNITS_PER_YUAN = 10000;

export const amountPrivacyEnabled = signal(false);

function groupSizeFor(tag: string): number {
  return tag.split("-")[0] === "en" ? 3 : 4;
}

function joinGroups(digits: string, size: number): string {
  const groups: string[] = [];
  for (let i = digits.length; i > 0; i -= size) {
    groups.unshift(digits.slice(Math.max(0, i - size), i));
  }
  return groups.join(",");
}

function groupNumberString(numStr: string, size: number): string {
  const sign = numStr.startsWith("-") ? "-" : "";
  const body = sign ? numStr.slice(1) : numStr;
  const dot = body.indexOf(".");
  if (dot === -1) return `${sign}${joinGroups(body, size)}`;
  return `${sign}${joinGroups(body.slice(0, dot), size)}${body.slice(dot)}`;
}

const QUANTITY_DECIMALS = 4;

export function formatQuantity(quantity: number, locale: string = deviceLocale()): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  const fixed = quantity.toFixed(QUANTITY_DECIMALS);
  const trimmed = fixed.replace(/0+$/, "").replace(/\.$/, "");
  const normalized = trimmed === "-0" ? "0" : trimmed;
  return groupNumberString(normalized, groupSizeFor(locale));
}

export function formatAmount(
  cents: number,
  currency?: Currency,
  locale: string = deviceLocale(),
): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  const dp = currency?.decimal_places ?? 2;
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const value = abs / Math.pow(10, dp);
  const fixed = value.toFixed(dp);
  const trimmed = dp > 0 ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
  const symbol = currency?.symbol ?? "";
  return `${sign}${symbol}${groupNumberString(trimmed, groupSizeFor(locale))}`;
}

export function formatAmountFixed(
  cents: number,
  currency?: Currency,
  locale: string = deviceLocale(),
): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  const dp = currency?.decimal_places ?? 2;
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const value = abs / Math.pow(10, dp);
  const fixed = value.toFixed(dp);
  const symbol = currency?.symbol ?? "";
  return `${sign}${symbol}${groupNumberString(fixed, groupSizeFor(locale))}`;
}

export function formatCount(count: number, locale: string = deviceLocale()): string {
  return groupNumberString(String(Math.trunc(count)), groupSizeFor(locale));
}

export function formatPercentValue(value: number, locale: string = deviceLocale()): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  return `${groupNumberString(String(value), groupSizeFor(locale))}%`;
}

export function formatRate(rate: number): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  const pct = rate * 100;
  const rounded = Math.abs(pct) < 0.005 ? 0 : pct;
  const sign = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
  return `${sign}${Math.abs(rounded).toFixed(2)}%`;
}

export function centsToYuan(cents: number, currency?: Currency): number {
  const dp = currency?.decimal_places ?? 2;
  return cents / Math.pow(10, dp);
}

export function formatPrice(
  price: number,
  currency?: Currency,
  locale: string = deviceLocale(),
): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  const sign = price < 0 ? "-" : "";
  const abs = Math.abs(price);
  const fixed = (abs / PRICE_UNITS_PER_YUAN).toFixed(4);
  const trimmed = fixed.replace(/0+$/, "").replace(/\.$/, "");
  const symbol = currency?.symbol ?? "";
  return `${sign}${symbol}${groupNumberString(trimmed, groupSizeFor(locale))}`;
}

function parseNumericYuan(yuan: string | number): number | null {
  const trimmed = typeof yuan === "number" ? String(yuan) : yuan.trim();
  if (!trimmed) return null;
  if (!/^-?\d*\.?\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export function yuanToPrice(yuan: string | number): number | null {
  const num = parseNumericYuan(yuan);
  if (num === null) return null;
  const price = Math.round(Number((num * PRICE_UNITS_PER_YUAN).toFixed(8)));
  return Number.isSafeInteger(price) ? price : null;
}

export function priceToYuan(price: number): number {
  return price / PRICE_UNITS_PER_YUAN;
}

export function yuanToCents(yuan: string | number, currency?: Currency): number | null {
  const num = parseNumericYuan(yuan);
  if (num === null) return null;
  const dp = currency?.decimal_places ?? 2;
  const cents = Math.round(Number((num * Math.pow(10, dp)).toFixed(8)));
  if (!Number.isSafeInteger(cents)) return null;
  return cents === 0 ? 0 : cents;
}

function splitCents(cents: number): { sign: string; yuan: string; fen: string; fenRaw: number } {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const yuan = String(Math.floor(abs / 100));
  const fenRaw = abs % 100;
  return { sign, yuan, fen: String(fenRaw).padStart(2, "0"), fenRaw };
}

export function formatCentsDisplay(
  cents: number,
  symbol = "¥",
  locale: string = deviceLocale(),
  masked: boolean = amountPrivacyEnabled(),
): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  const { sign, yuan, fen, fenRaw } = splitCents(cents);
  const yuanStr = groupNumberString(yuan, groupSizeFor(locale));
  const fenStr = fenRaw === 0 ? "" : `.${fen.replace(/0+$/, "")}`;
  return `${sign}${symbol}${yuanStr}${fenStr}`;
}

export function formatCentsFixed(
  cents: number,
  symbol = "¥",
  locale: string = deviceLocale(),
): string {
  if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
  const { sign, yuan, fen } = splitCents(cents);
  const yuanStr = groupNumberString(yuan, groupSizeFor(locale));
  return `${sign}${symbol}${yuanStr}.${fen}`;
}

export function centsToInputText(cents: number | null): string {
  if (cents === null) return "";
  const { sign, yuan, fen } = splitCents(cents);
  return `${sign}${yuan}.${fen}`;
}

export interface MoneyParseResult {
  ok: boolean;
  cents: number | null;
  error?: string;
}

export function parseYuanToCents(
  raw: string,
  options?: { minCents?: number; maxCents?: number; allowNegative?: boolean; required?: boolean },
): MoneyParseResult {
  const cleaned = raw
    .trim()
    .replace(/^[¥￥]/, "")
    .replace(/,/g, "")
    .trim();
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
