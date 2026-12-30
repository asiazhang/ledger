import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-i18n-keys.ts");

const tmpDirs: string[] = [];

function makeLocaleDir(root: string, tag: string, files: Record<string, unknown>): void {
  mkdirSync(root, { recursive: true });
  for (const [domain, content] of Object.entries(files)) {
    writeFileSync(join(root, `${domain}.${tag}.json`), JSON.stringify({ [domain]: content }));
  }
}

interface FixtureOptions {
  rustSrc?: string;
  zhErrors?: Record<string, unknown>;
  enErrors?: Record<string, unknown>;
}

function makeFixture(
  zhFiles: Record<string, unknown>,
  enFiles: Record<string, unknown>,
  options: FixtureOptions = {},
): string {
  const root = mkdtempSync(join(tmpdir(), "i18n-keys-"));
  tmpDirs.push(root);
  const locales = join(root, "locales");
  makeLocaleDir(locales, "zh-Hans", { errors: options.zhErrors ?? {}, ...zhFiles });
  makeLocaleDir(locales, "en", { errors: options.enErrors ?? {}, ...enFiles });
  const rust = join(root, "rust");
  mkdirSync(rust, { recursive: true });
  writeFileSync(join(rust, "lib.rs"), options.rustSrc ?? "// 无码化构造点\n");
  return root;
}

function run(root: string) {
  return runGateScript(script, [join(root, "locales"), join(root, "rust")]);
}

afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

describe("i18n key 全等校验（check.sh 质量门槛）", () => {
  it("真实仓库默认通过：两语言 key 全等且码化错误模板全覆盖（现行仓库绿）", () => {
    const r = runGateScript(script);
    expect(r.status).toBe(0);
    expect(r.output).toContain("i18n key 全等");
    expect(r.output).toMatch(/码化错误模板覆盖：[1-9]\d* 个码化错误码/);
  });

  it("两语言 key 集合全等时通过", () => {
    const dir = makeFixture(
      { common: { save: "保存", nested: { ok: "确定" } }, tx: { title: "交易" } },
      {
        common: { save: "Save", nested: { ok: "OK" } },
        tx: { title: "Transactions" },
      },
    );
    const { status, output } = run(dir);
    expect(status).toBe(0);
    expect(output).toContain("全等");
  });

  it("源语言独有 key（漏翻）→ 失败并列出缺失项", () => {
    const dir = makeFixture(
      { common: { save: "保存", cancel: "取消" } },
      { common: { save: "Save" } },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("common.cancel");
  });

  it("其他 locale 独有 key（多余）→ 失败并列出多余项", () => {
    const dir = makeFixture(
      { common: { save: "保存" } },
      { common: { save: "Save", extra: "Extra" } },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("common.extra");
  });

  it("多域多文件：任一域有差异即失败（双向都查）", () => {
    const dir = makeFixture(
      { common: { ok: "确定" }, tx: { a: "甲", b: "乙" } },
      { common: { ok: "OK", zh: "多余" }, tx: { a: "A" } },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("tx.b");
    expect(output).toContain("common.zh");
  });

  it("%{name} 占位符改错 → 失败并列出 key", () => {
    const dir = makeFixture(
      { common: { greet: "你好，%{name}！" } },
      { common: { greet: "Hello, %{nombre}!" } },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("common.greet");
  });

  it("旧 {name} 占位符残留 → 失败", () => {
    const dir = makeFixture(
      { common: { greet: "你好，{name}！" } },
      { common: { greet: "Hello, {name}!" } },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("旧占位符残留");
    expect(output).toContain("common.greet");
  });
});

describe("码化错误模板覆盖守门（issue #1188 / ADR-0050）", () => {
  it("码化构造码在两语言 errors.json 均有模板 → 通过", () => {
    const dir = makeFixture(
      { common: { save: "保存" } },
      { common: { save: "Save" } },
      {
        rustSrc: `fn f() { AppError::coded("fx.rate-missing", "缺少汇率"); }\n`,
        zhErrors: { fx: { "rate-missing": "缺少汇率" } },
        enErrors: { fx: { "rate-missing": "exchange rate missing" } },
      },
    );
    const { status, output } = run(dir);
    expect(status).toBe(0);
    expect(output).toContain("码化错误模板覆盖");
  });

  it("缺模板的码化构造码 → 失败并列出缺失码", () => {
    const dir = makeFixture(
      { common: { save: "保存" } },
      { common: { save: "Save" } },
      {
        rustSrc: `fn f() { AppError::codedp_not_found("trade.detail-not-found", "交易不存在"); }\n`,
      },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("trade.detail-not-found");
  });

  it("仅 en 缺模板 → 失败（双向校验）", () => {
    const dir = makeFixture(
      { common: { save: "保存" } },
      { common: { save: "Save" } },
      {
        rustSrc: `fn f() { AppError::coded("account.not-found", "账户不存在"); }\n`,
        zhErrors: { account: { "not-found": "账户不存在: %{0}" } },
      },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("account.not-found");
  });

  it("const 常量引用型构造点解析为常量值参与校验", () => {
    const dir = makeFixture(
      { common: { save: "保存" } },
      { common: { save: "Save" } },
      {
        rustSrc: `const RATE_CODE: &str = "fx.rate-missing";\nfn f() { AppError::coded(RATE_CODE, "缺少汇率"); }\n`,
      },
    );
    const { status, output } = run(dir);
    expect(status).toBe(1);
    expect(output).toContain("fx.rate-missing");
  });

  it("注释、#[cfg(test)] 块与测试路径内的构造点不入枚举", () => {
    const dir = makeFixture(
      { common: { save: "保存" } },
      { common: { save: "Save" } },
      {
        rustSrc: [
          '// AppError::coded("comment.only", "注释不算")',
          '/* AppError::coded("block.only", "块注释不算") */',
          "#[cfg(test)]",
          "mod tests {",
          '  fn t() { AppError::coded("testmod.only", "测试不算"); }',
          "}",
          'fn real() { AppError::coded("covered.code", "正文算"); }',
        ].join("\n"),
        zhErrors: { covered: { code: "有模板" } },
        enErrors: { covered: { code: "covered" } },
      },
    );
    const rustTests = join(dir, "rust", "tests");
    mkdirSync(rustTests, { recursive: true });
    writeFileSync(
      join(rustTests, "steps.rs"),
      'fn t() { AppError::coded("testfile.only", "测试文件不算"); }\n',
    );
    const { status, output } = run(dir);
    expect(status).toBe(0);
    expect(output).toContain("码化错误模板覆盖");
  });

  it("注释掩码口径（issue #1741 收口）：嵌套块注释内的构造点不入枚举", () => {
    const dir = makeFixture(
      { common: { save: "保存" } },
      { common: { save: "Save" } },
      {
        rustSrc: [
          '/* outer /* inner */ AppError::coded("nested.only", "嵌套不算") */',
          'fn real() { AppError::coded("covered.code", "正文算"); }',
        ].join("\n"),
        zhErrors: { covered: { code: "有模板" } },
        enErrors: { covered: { code: "covered" } },
      },
    );
    const { status, output } = run(dir);
    expect(status).toBe(0);
    expect(output).toContain("码化错误模板覆盖");
  });
});
