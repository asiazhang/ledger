import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { scanLocaleJson, scanUiCopy, scanUiSource } from "./check-ui-copy.ts";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");
const script = gateScript("check-ui-copy.ts");

describe("check-ui-copy", () => {
  it("真实仓库通过：UI locale 与非测试源码无内部技术细节残留", () => {
    expect(scanUiCopy(repoRoot)).toEqual([]);
    const r = runGateScript(script);
    expect(r.status).toBe(0);
    expect(r.output).toContain("UI 文案守门通过");
  });

  it("拦截 locale JSON 中的 ADR / 追踪编号 / 内部工程术语", () => {
    const violations = scanLocaleJson(
      "apps/nsh-ui/src/locales/zh-CN/reports.json",
      JSON.stringify({
        balanceSheet: {
          tooltip: "与首页净资产严格对齐（ADR-0020）",
        },
        fixedVsVariable: {
          note: "参见 ADR 与 issue #123、spec #456、PR #789",
        },
        errors: {
          ipc: "负值无上限仅限 IPC",
          failClosed: "Missing FX rates fail closed",
          mvp: "暂不支持（MVP 未实现）",
          schema: "备份 schema v2",
        },
      }),
    );
    expect(violations.map((v) => `${v.location}:${v.rule}`)).toEqual([
      "balanceSheet.tooltip:adr-ref",
      "fixedVsVariable.note:adr-ref",
      "fixedVsVariable.note:tracker-ref",
      "errors.ipc:internal-jargon-ipc",
      "errors.failClosed:internal-jargon-fail-closed",
      "errors.mvp:internal-jargon-mvp",
      "errors.schema:zh-schema-jargon",
    ]);
  });

  it("放行英文常规表述、插值占位符及含子串的非违规词", () => {
    const violations = [
      ...scanLocaleJson(
        "apps/nsh-ui/src/locales/en-US/settings.json",
        JSON.stringify({
          address: "Shipping Address",
          reconcile: "Reconciliation Issue",
          report: "Report an Issue",
          schemaTitle: "Database schema is abnormal",
          mvpNote: "Multi-currency view",
        }),
      ),
      ...scanLocaleJson(
        "apps/nsh-ui/src/locales/zh-CN/settings.json",
        JSON.stringify({
          restorePreviewSchema: "数据结构版本：v{schema}（本机期望 v{expected}）",
        }),
      ),
    ];
    expect(violations).toEqual([]);
  });

  it("拦截 TSX/TS 字符串与 JSX 文本中的 ADR，忽略标识符和 import 路径", () => {
    const src = [
      'import { foo } from "./ADR-0001/module";',
      "export function Demo(active: boolean) {",
      "  const loadRememberSupport = active;",
      "  const isSchemaDrift = false;",
      '  const msg = "Per ADR-0023, projected costs are excluded";',
      "  const tpl = `含 ADR-0020 的说明`;",
      "  return (",
      "    <Text data-ok={loadRememberSupport && !isSchemaDrift}>",
      "      说明（ADR-0020）",
      "    </Text>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanUiSource("apps/nsh-ui/src/Demo.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual(["adr-ref", "adr-ref", "adr-ref"]);
    expect(violations.map((v) => v.location.split(":")[0])).toEqual(["5", "6", "9"]);
  });
});
