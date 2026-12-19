export type AmountJudgment =
  | { kind: "ok"; yuan: number }
  | { kind: "empty" }
  | { kind: "parse-error" }
  | { kind: "over-precision" };

export type QuantityJudgment =
  | { kind: "ok"; value: number }
  | { kind: "empty" }
  | { kind: "parse-error" }
  | { kind: "over-precision" };

export type PriceJudgment =
  | { kind: "ok"; yuan: number }
  | { kind: "empty" }
  | { kind: "parse-error" }
  | { kind: "over-precision" };

export type RequiredTextJudgment = { kind: "ok" } | { kind: "empty" };

export type MinLengthJudgment = { kind: "ok" } | { kind: "empty" } | { kind: "too-short" };

export type FieldErrorKind = Exclude<
  AmountJudgment | QuantityJudgment | PriceJudgment | RequiredTextJudgment | MinLengthJudgment,
  { kind: "ok" }
>["kind"];

export interface FieldTiming {
  touched: boolean;
  saveAttempted: boolean;
}

function judgeDecimalText(
  text: string,
  maxDecimals: number,
): { kind: "ok"; value: number } | { kind: "empty" | "parse-error" | "over-precision" } {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "empty" };
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) return { kind: "parse-error" };
  const dot = trimmed.indexOf(".");
  if (dot !== -1 && trimmed.length - dot - 1 > maxDecimals) return { kind: "over-precision" };
  return { kind: "ok", value: Number(trimmed) };
}

const MAX_EXPRESSION_LENGTH = 64;
const MAX_EXPRESSION_VALUE = 999_999_999_999;
const EXPRESSION_NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)/;

function roundToCents(value: number): number {
  return Number(value.toFixed(2));
}

export function evaluateAmountExpression(text: string): number | null {
  const source = text.trim();
  if (!source || source.length > MAX_EXPRESSION_LENGTH) return null;
  if (!/^[0-9.+\-*/\s]+$/.test(source)) return null;
  let pos = 0;

  function skipSpaces(): void {
    while (pos < source.length && /\s/.test(source[pos])) pos += 1;
  }

  function bounded(value: number): number | null {
    return Number.isFinite(value) && Math.abs(value) <= MAX_EXPRESSION_VALUE ? value : null;
  }

  function parseFactor(allowSign = false): number | null {
    skipSpaces();
    let sign = 1;
    if (allowSign && (source[pos] === "-" || source[pos] === "+")) {
      sign = source[pos] === "-" ? -1 : 1;
      pos += 1;
      skipSpaces();
    }
    const match = EXPRESSION_NUMBER.exec(source.slice(pos));
    if (!match) return null;
    pos += match[0].length;
    return bounded(sign * Number(match[0]));
  }

  function parseTerm(allowSign = false): number | null {
    let value = parseFactor(allowSign);
    if (value === null) return null;
    for (;;) {
      skipSpaces();
      const op = source[pos];
      if (op !== "*" && op !== "/") return value;
      pos += 1;
      const rhs = parseFactor();
      if (rhs === null) return null;
      if (op === "/" && rhs === 0) return null;
      const next = bounded(op === "*" ? value * rhs : value / rhs);
      if (next === null) return null;
      value = next;
    }
  }

  function parseSum(): number | null {
    let value = parseTerm(true);
    if (value === null) return null;
    for (;;) {
      skipSpaces();
      const op = source[pos];
      if (op !== "+" && op !== "-") return value;
      pos += 1;
      const rhs = parseTerm();
      if (rhs === null) return null;
      const next = bounded(op === "+" ? value + rhs : value - rhs);
      if (next === null) return null;
      value = next;
    }
  }

  const result = parseSum();
  if (result === null) return null;
  skipSpaces();
  return pos === source.length ? result : null;
}

function hasExpressionOperator(text: string): boolean {
  return /[+\-*/]/.test(text.trim().slice(1));
}

export function amountExpressionBackfill(text: string): string | null {
  if (!hasExpressionOperator(text)) return null;
  const evaluated = evaluateAmountExpression(text);
  return evaluated === null ? null : String(roundToCents(evaluated));
}

export function judgeAmountText(text: string): AmountJudgment {
  const judgment = judgeDecimalText(text, 2);
  if (judgment.kind === "ok") return { kind: "ok", yuan: judgment.value };
  if (judgment.kind === "parse-error" && hasExpressionOperator(text)) {
    const evaluated = evaluateAmountExpression(text);
    if (evaluated !== null) return { kind: "ok", yuan: roundToCents(evaluated) };
  }
  return judgment;
}

export function judgeQuantityText(text: string): QuantityJudgment {
  const judgment = judgeDecimalText(text, 4);
  return judgment.kind === "ok" ? { kind: "ok", value: judgment.value } : judgment;
}

export function judgePriceText(text: string): PriceJudgment {
  const judgment = judgeDecimalText(text, 4);
  return judgment.kind === "ok" ? { kind: "ok", yuan: judgment.value } : judgment;
}

export function judgeRequiredText(value: string | null | undefined): RequiredTextJudgment {
  return value != null && value.trim() ? { kind: "ok" } : { kind: "empty" };
}

export function judgeMinLengthText(text: string, min: number): MinLengthJudgment {
  if (!text) return { kind: "empty" };
  return text.length >= min ? { kind: "ok" } : { kind: "too-short" };
}

export function fieldErrorKind(
  judgment: { kind: "ok" | FieldErrorKind },
  timing: FieldTiming,
): FieldErrorKind | null {
  if (judgment.kind === "ok") return null;
  if (judgment.kind === "empty") return timing.touched || timing.saveAttempted ? "empty" : null;
  return judgment.kind;
}
