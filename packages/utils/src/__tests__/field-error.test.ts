import { describe, it, expect } from "vitest";
import {
  amountExpressionBackfill,
  evaluateAmountExpression,
  judgeAmountText,
  judgeQuantityText,
  judgePriceText,
  judgeRequiredText,
  judgeMinLengthText,
  fieldErrorKind,
  type AmountJudgment,
} from "../field-error";

describe("judgeAmountText（金额格式判定闭集）", () => {
  describe("必填为空", () => {
    it("空字符串 → empty", () => {
      expect(judgeAmountText("")).toEqual({ kind: "empty" });
    });

    it("纯空白（含全角空格外的常见空白）→ empty", () => {
      expect(judgeAmountText("   ")).toEqual({ kind: "empty" });
      expect(judgeAmountText("\t\n")).toEqual({ kind: "empty" });
    });
  });

  describe("合法（ok，携带元的数值）", () => {
    it.each([
      ["12", 12],
      ["0", 0],
      ["007", 7],
      ["12.5", 12.5],
      ["12.55", 12.55],
      ["0.05", 0.05],
      [".5", 0.5],
      ["12.", 12],
      [" 12.5 ", 12.5],
      ["99999999.99", 99999999.99],
    ])("%s → ok %s", (text, yuan) => {
      expect(judgeAmountText(text)).toEqual({ kind: "ok", yuan });
    });

    it("负数可解析（不属格式错误闭集，业务类校验走提交时既有通道）", () => {
      expect(judgeAmountText("-5")).toEqual({ kind: "ok", yuan: -5 });
    });
  });

  describe("解析失败（parse-error）", () => {
    it.each(["4.30发", "abc", "1e3", "1,000", "4.3.0", "１２３", ".", "-", "12.5. ", "1 2"])(
      "%s → parse-error",
      (text) => {
        expect(judgeAmountText(text)).toEqual({ kind: "parse-error" });
      },
    );
  });

  describe("超出表示精度（over-precision，金额以整数分表达、至多两位小数）", () => {
    it.each(["4.305", "0.001", ".505", "12.123", "-.005"])("%s → over-precision", (text) => {
      expect(judgeAmountText(text)).toEqual({ kind: "over-precision" });
    });
  });
});

describe("evaluateAmountExpression（金额简单算式安全求值）", () => {
  it.each([
    ["12+8.5", 20.5],
    ["20*3", 60],
    ["2+3*4", 14],
    ["10-2-3", 5],
    ["8/2/2", 2],
    ["-5+2", -3],
    [".5*2", 1],
    ["12.", 12],
    [" 12 + 8.5 ", 20.5],
    ["10/4", 2.5],
  ])("%s → %s", (text, value) => {
    expect(evaluateAmountExpression(text)).toBe(value);
  });

  it.each([
    "",
    "   ",
    "abc",
    "1e3",
    "1,000",
    "12++8",
    "12+",
    "/2",
    "1/0",
    "0/0",
    "1..2",
    "(1+2)",
    "1 2",
    "12;8",
    "999999999*999999999",
    "9".repeat(70),
  ])("%s → null（非法式/除零/溢出）", (text) => {
    expect(evaluateAmountExpression(text)).toBeNull();
  });

  it("算式金额判定：合法算式 ok 并按分回填，非法式仍 parse-error", () => {
    expect(judgeAmountText("12+8.5")).toEqual({ kind: "ok", yuan: 20.5 });
    expect(judgeAmountText("20*3")).toEqual({ kind: "ok", yuan: 60 });
    expect(judgeAmountText("10/3")).toEqual({ kind: "ok", yuan: 3.33 });
    expect(judgeAmountText("12+abc")).toEqual({ kind: "parse-error" });
    expect(judgeAmountText("1/0")).toEqual({ kind: "parse-error" });
    expect(judgeAmountText("4.305")).toEqual({ kind: "over-precision" });
  });

  it("失焦回填：仅合法算式回填纯数字文本，纯数字与非法式不回填", () => {
    expect(amountExpressionBackfill("12+8.5")).toBe("20.5");
    expect(amountExpressionBackfill("20*3")).toBe("60");
    expect(amountExpressionBackfill("10/3")).toBe("3.33");
    expect(amountExpressionBackfill("12.5")).toBeNull();
    expect(amountExpressionBackfill("1/0")).toBeNull();
    expect(amountExpressionBackfill("abc")).toBeNull();
  });
});

describe("judgeQuantityText（数量格式判定闭集，输入粒度至多四位小数）", () => {
  describe("必填为空", () => {
    it("空字符串 / 纯空白 → empty", () => {
      expect(judgeQuantityText("")).toEqual({ kind: "empty" });
      expect(judgeQuantityText("  ")).toEqual({ kind: "empty" });
    });
  });

  describe("合法（ok，携带数值）", () => {
    it.each([
      ["100", 100],
      ["0", 0],
      ["0.5", 0.5],
      ["0.0001", 0.0001],
      ["12.", 12],
      [".5", 0.5],
      [" 12 ", 12],
    ])("%s → ok %s", (text, value) => {
      expect(judgeQuantityText(text)).toEqual({ kind: "ok", value });
    });

    it("负数可解析（业务类校验留提交通道）", () => {
      expect(judgeQuantityText("-5")).toEqual({ kind: "ok", value: -5 });
    });
  });

  describe("解析失败（parse-error）", () => {
    it.each(["4.30发", "abc", "1e3", "1,000", "4.3.0", ".", "-", "1 2"])(
      "%s → parse-error",
      (text) => {
        expect(judgeQuantityText(text)).toEqual({ kind: "parse-error" });
      },
    );
  });

  describe("超出表示精度（over-precision，至多四位小数）", () => {
    it.each(["1.23456", "0.00005", ".12345", "12.12345"])("%s → over-precision", (text) => {
      expect(judgeQuantityText(text)).toEqual({ kind: "over-precision" });
    });
  });
});

describe("judgePriceText（价格格式判定闭集，至多四位小数）", () => {
  describe("必填为空", () => {
    it("空字符串 / 纯空白 → empty", () => {
      expect(judgePriceText("")).toEqual({ kind: "empty" });
      expect(judgePriceText("  ")).toEqual({ kind: "empty" });
    });
  });

  describe("合法（ok，携带元的数值）", () => {
    it.each([
      ["12", 12],
      ["1.5", 1.5],
      ["0.0001", 0.0001],
      ["12.", 12],
      [".5", 0.5],
      [" 1.5 ", 1.5],
    ])("%s → ok %s", (text, yuan) => {
      expect(judgePriceText(text)).toEqual({ kind: "ok", yuan });
    });

    it("负数可解析（业务类校验留提交通道）", () => {
      expect(judgePriceText("-1")).toEqual({ kind: "ok", yuan: -1 });
    });
  });

  describe("解析失败（parse-error）", () => {
    it.each(["1.23元", "abc", "1e3", "1,000", "1.2.3", ".", "-"])("%s → parse-error", (text) => {
      expect(judgePriceText(text)).toEqual({ kind: "parse-error" });
    });
  });

  describe("超出表示精度（over-precision，至多四位小数）", () => {
    it.each(["1.23456", "0.00005", ".10005"])("%s → over-precision", (text) => {
      expect(judgePriceText(text)).toEqual({ kind: "over-precision" });
    });
  });
});

describe("judgeRequiredText（必填口径）", () => {
  it("null / undefined / 空串 / 纯空白 → empty", () => {
    expect(judgeRequiredText(null)).toEqual({ kind: "empty" });
    expect(judgeRequiredText(undefined)).toEqual({ kind: "empty" });
    expect(judgeRequiredText("")).toEqual({ kind: "empty" });
    expect(judgeRequiredText("   ")).toEqual({ kind: "empty" });
  });

  it("非空白文本 → ok", () => {
    expect(judgeRequiredText("现金")).toEqual({ kind: "ok" });
    expect(judgeRequiredText(" x ")).toEqual({ kind: "ok" });
  });
});

describe("judgeMinLengthText（最小长度判定，issue #650 主口令 ≥8 首批消费）", () => {
  it("空串 → empty（空值是否红由装配按时机判定，本处不代判）", () => {
    expect(judgeMinLengthText("", 8)).toEqual({ kind: "empty" });
  });

  it("长度恰为下限 → ok（边界值可提交）", () => {
    expect(judgeMinLengthText("12345678", 8)).toEqual({ kind: "ok" });
  });

  it("长度超过下限 → ok", () => {
    expect(judgeMinLengthText("123456789", 8)).toEqual({ kind: "ok" });
  });

  it("短于下限 → too-short（格式类：即时红；不拦截键入由消费方保证）", () => {
    expect(judgeMinLengthText("1234567", 8)).toEqual({ kind: "too-short" });
  });

  it("空白字符按原样计长（主口令逐字符有效，不做 trim）", () => {
    expect(judgeMinLengthText("  ab    ", 8)).toEqual({ kind: "ok" });
    expect(judgeMinLengthText(" ab ", 8)).toEqual({ kind: "too-short" });
  });
});

describe("fieldErrorKind（错误态装配：格式类即时红，空值红在失焦或保存尝试后）", () => {
  const untouched = { touched: false, saveAttempted: false };

  it("合法判定永无错误态（任意时机）", () => {
    const okJudgment: AmountJudgment = { kind: "ok", yuan: 1 };
    expect(fieldErrorKind(okJudgment, untouched)).toBeNull();
    expect(fieldErrorKind(okJudgment, { touched: true, saveAttempted: true })).toBeNull();
  });

  it("解析失败即时红（不待失焦/保存尝试）", () => {
    expect(fieldErrorKind({ kind: "parse-error" }, untouched)).toBe("parse-error");
  });

  it("超出精度即时红", () => {
    expect(fieldErrorKind({ kind: "over-precision" }, untouched)).toBe("over-precision");
  });

  it("过短（too-short）即时红（不待失焦/保存尝试，issue #650）", () => {
    expect(fieldErrorKind({ kind: "too-short" }, untouched)).toBe("too-short");
  });

  it("空值：初始未触碰未尝试 → 不红（不惩罚尚未输入）", () => {
    expect(fieldErrorKind({ kind: "empty" }, untouched)).toBeNull();
  });

  it("空值：失焦后 → 红", () => {
    expect(fieldErrorKind({ kind: "empty" }, { touched: true, saveAttempted: false })).toBe(
      "empty",
    );
  });

  it("空值：保存尝试后 → 红（提交意图触发兜底红态）", () => {
    expect(fieldErrorKind({ kind: "empty" }, { touched: false, saveAttempted: true })).toBe(
      "empty",
    );
  });

  it("空值：失焦 + 保存尝试 → 红", () => {
    expect(fieldErrorKind({ kind: "empty" }, { touched: true, saveAttempted: true })).toBe("empty");
  });
});
