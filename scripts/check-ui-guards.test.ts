import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ALLOWED_NAIVE_IMPORTS } from "./check-ui-guards.ts";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-ui-guards.ts");
const run = (args: string[] = []) => runGateScript(script, args);

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function makeFixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "check-ui-guards-"));
  tempDirs.push(root);
  for (const [relPath, content] of Object.entries(files)) {
    const abs = join(root, relPath);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

describe("check-ui-guards（前端 UI 与收口守门）", () => {
  it("真实仓库默认通过：零豁免全量绿", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.output).toContain("UI 与收口守门");
  });

  it("空扫描根拒绝假绿（零源文件即红）", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-ui-guards-empty-"));
    tempDirs.push(dir);
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("扫描面为空");
  });

  describe("规则 1：Naive UI 弹层 / 选择器封装与 useDialog 收口", () => {
    it("禁止 9 个受管符号在非测试源码中直接导入（含多行与别名导入）", () => {
      for (const symbol of Object.keys(ALLOWED_NAIVE_IMPORTS)) {
        const root = makeFixture({
          "src/views/BadImport.ts": [
            "import {",
            "  NButton,",
            `  ${symbol} as LocalAlias,`,
            '} from "naive-ui";',
            "export const x = [NButton, LocalAlias];",
            "",
          ].join("\n"),
        });
        const r = run([root]);
        expect(r.status, `${symbol} 应触发违例`).toBe(1);
        expect(r.output).toContain("src/views/BadImport.ts:3");
        expect(r.output).toContain(symbol);
      }
    });

    it("动态 import 与命名空间访问同样拦截", () => {
      const dynamicRoot = makeFixture({
        "src/views/DynamicBad.ts":
          'export async function load() { const { NDrawer } = await import("naive-ui"); return NDrawer; }\n',
      });
      const dynRes = run([dynamicRoot]);
      expect(dynRes.status).toBe(1);
      expect(dynRes.output).toContain("NDrawer");

      const nsRoot = makeFixture({
        "src/views/NamespaceBad.ts":
          'import * as Naive from "naive-ui";\nexport const C = Naive.NDatePicker;\n',
      });
      const nsRes = run([nsRoot]);
      expect(nsRes.status).toBe(1);
      expect(nsRes.output).toContain("NDatePicker");
    });

    it("模板字面量、拼接、export *、then 解构、命名空间解构/下标/别名转发均拦截", () => {
      const cases: Array<[string, string, string]> = [
        [
          "模板字面量动态 import",
          "export const load = async () => { const { NModal } = await import(`naive-ui`); return NModal; }\n",
          "NModal",
        ],
        [
          "拼接动态 import",
          'export const load = () => import("naive-" + "ui");\n',
          "禁止动态拼接或插值导入 naive-ui",
        ],
        ["export * 全量再导出", 'export * from "naive-ui";\n', "export *"],
        ["export * as 全量再导出", 'export * as Naive from "naive-ui";\n', "export *"],
        [
          "动态 import().then 解构",
          'export const load = () => import("naive-ui").then(({ NDrawer }) => NDrawer);\n',
          "NDrawer",
        ],
        [
          "动态 import 绑定变量点访问",
          'export const load = async () => { const N = await import("naive-ui"); return N.NPopover; }\n',
          "NPopover",
        ],
        [
          "命名空间下标访问",
          'import * as N from "naive-ui";\nexport const C = N["NModal"];\n',
          "NModal",
        ],
        [
          "命名空间解构",
          'import * as N from "naive-ui";\nconst { NSelect } = N;\nexport { NSelect };\n',
          "NSelect",
        ],
        [
          "命名空间别名转发",
          'import * as N from "naive-ui";\nconst M = N;\nexport const C = M.NDatePicker;\n',
          "NDatePicker",
        ],
        [
          "计算属性键解构",
          'export const load = async () => { const { ["NModal"]: M } = await import("naive-ui"); return M; }\n',
          "NModal",
        ],
      ];
      for (const [label, source, expected] of cases) {
        const r = run([makeFixture({ "src/views/Bypass.ts": source })]);
        expect(r.status, `${label} 应拦截`).toBe(1);
        expect(r.output, `${label} 输出应含 ${expected}`).toContain(expected);
      }
    });

    it("Intl 下标/解构访问与 Storage 下标访问同样拦截且不误报普通字符串", () => {
      const badRoot = makeFixture({
        "src/views/IntlBracket.ts": 'export const F = Intl["NumberFormat"];\n',
        "src/views/IntlDestructure.ts":
          "const { NumberFormat } = Intl;\nexport { NumberFormat };\n",
        "src/views/StorageBracket.ts": 'export const v = window["localStorage"].getItem("k");\n',
      });
      const badRes = run([badRoot]);
      expect(badRes.status).toBe(1);
      expect(badRes.output).toContain("IntlBracket.ts:1");
      expect(badRes.output).toContain("IntlDestructure.ts:1");
      expect(badRes.output).toContain("StorageBracket.ts:1");

      const okRoot = makeFixture({
        "src/views/SafeStrings.ts": [
          "export const a = 'Intl[\"NumberFormat\"]';",
          "export const b = 'window[\"localStorage\"]';",
          "export const c = 'const { NumberFormat } = Intl';",
          "",
        ].join("\n"),
      });
      expect(run([okRoot]).status).toBe(0);
    });

    it("跨封装文件越界导入（如 AppSelect.vue 导入 NModal）→ 失败", () => {
      const root = makeFixture({
        "packages/ui-kit/src/AppSelect.vue": [
          '<script setup lang="ts">',
          'import { NModal, NSelect } from "naive-ui";',
          "</script>",
          "<template><NSelect /><NModal /></template>",
          "",
        ].join("\n"),
      });
      const r = run([root]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("packages/ui-kit/src/AppSelect.vue:2");
      expect(r.output).toContain("NModal");
    });

    it("各自合法宿主包装、测试文件、注释提及、纯类型导入均放行", () => {
      const files: Record<string, string> = {};
      for (const [symbol, hostRel] of Object.entries(ALLOWED_NAIVE_IMPORTS)) {
        if (hostRel.endsWith(".vue")) {
          files[hostRel] = [
            '<script setup lang="ts">',
            `import { ${symbol} } from "naive-ui";`,
            "</script>",
            `<template><${symbol} /></template>`,
            "",
          ].join("\n");
        } else {
          files[hostRel] = `import { ${symbol} } from "naive-ui";\nexport { ${symbol} };\n`;
        }
      }
      files["src/__tests__/Overlay.test.ts"] =
        'import { NModal, useDialog } from "naive-ui";\nexport { NModal, useDialog };\n';
      files["packages/ui-kit/src/__tests__/Wrapper.test.ts"] =
        'import { NSelect } from "naive-ui";\nexport { NSelect };\n';
      files["src/views/Sample.spec.ts"] =
        'import { NPopconfirm } from "naive-ui";\nexport { NPopconfirm };\n';
      files["src/views/SafeComments.ts"] = [
        '// import { NModal, useDialog } from "naive-ui";',
        '/* import { NDrawer } from "naive-ui"; */',
        'import type { DialogOptions } from "naive-ui";',
        "export type Opts = DialogOptions;",
        "",
      ].join("\n");

      const root = makeFixture(files);
      const r = run([root]);
      expect(r.status).toBe(0);
    });
  });

  describe("规则 2：NTabs / NTabPane display-directive=show / show:lazy 键一致性", () => {
    it("NTabs 声明 display-directive=show 或 show:lazy 时子 NTabPane 缺 key → 失败", () => {
      for (const directive of ["show", "show:lazy"]) {
        const root = makeFixture({
          "src/views/MissingKey.vue": [
            "<template>",
            `  <NTabs display-directive="${directive}">`,
            '    <NTabPane name="overview" />',
            "  </NTabs>",
            "</template>",
            "",
          ].join("\n"),
        });
        const r = run([root]);
        expect(r.status).toBe(1);
        expect(r.output).toContain("src/views/MissingKey.vue:3");
        expect(r.output).toContain("ntabs-key");
      }
    });

    it("同组任一兄弟 NTabPane 声明 display-directive=show/show:lazy 时其余无 key 页签 → 失败", () => {
      const root = makeFixture({
        "src/views/SiblingLazy.vue": [
          "<template>",
          "  <NTabs>",
          '    <NTabPane key="a" name="a" display-directive="show:lazy" />',
          '    <NTabPane name="b" />',
          "  </NTabs>",
          "</template>",
          "",
        ].join("\n"),
      });
      const r = run([root]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("src/views/SiblingLazy.vue:4");
    });

    it("key 与 name 不匹配、缺 name、动态绑定不一致、kebab-case 与 :display-directive 绑定 → 失败", () => {
      const cases: Array<[string, string]> = [
        [
          "src/views/MismatchStatic.vue",
          '<template><NTabs display-directive="show"><NTabPane key="a" name="b" /></NTabs></template>',
        ],
        [
          "src/views/MissingName.vue",
          '<template><NTabs display-directive="show"><NTabPane key="a" /></NTabs></template>',
        ],
        [
          "src/views/MismatchDynamic.vue",
          '<template><NTabs display-directive="show"><NTabPane v-for="t in tabs" :key="t.id" :name="t.name" /></NTabs></template>',
        ],
        [
          "src/views/StaticVsDynamic.vue",
          '<template><NTabs display-directive="show"><NTabPane :key="t.id" name="a" /></NTabs></template>',
        ],
        [
          "src/views/KebabBound.vue",
          '<template><n-tabs :display-directive="\'show\'"><n-tab-pane name="a" /></n-tabs></template>',
        ],
      ];
      for (const [rel, sfc] of cases) {
        const root = makeFixture({ [rel]: `${sfc}\n` });
        const r = run([root]);
        expect(r.status, `${rel} 应失败`).toBe(1);
        expect(r.output).toContain(rel);
      }
    });

    it("静态一致、v-for 动态一致、嵌套 NTabs 隔离、未启用 show 与 HTML 注释 → 通过", () => {
      const root = makeFixture({
        "src/views/GoodTabs.vue": [
          "<template>",
          '  <NTabs display-directive="show">',
          '    <NTabPane key="overview" name="overview" />',
          '    <NTabPane :key="\'pnl\'" name="pnl" display-directive="show:lazy">',
          "      <NTabs>",
          '        <NTabPane name="inner-a" />',
          '        <NTabPane name="inner-b" />',
          "      </NTabs>",
          "    </NTabPane>",
          '    <NTabPane v-for="tab in tabs" :key="tab.name" :name="tab.name" />',
          '    <template v-for="item in extra" :key="item">',
          '      <NTabPane :key="item" :name="item" />',
          "    </template>",
          '    <!-- <NTabPane name="commented-out" /> -->',
          "  </NTabs>",
          '  <NTabs display-directive="if">',
          '    <NTabPane name="unkeyed-if" />',
          "  </NTabs>",
          "</template>",
          "",
        ].join("\n"),
      });
      const r = run([root]);
      expect(r.status).toBe(0);
    });

    it("嵌套内层 NTabs 启用 show 且缺 key → 失败", () => {
      const root = makeFixture({
        "src/views/NestedBad.vue": [
          "<template>",
          "  <NTabs>",
          '    <NTabPane name="outer">',
          '      <NTabs display-directive="show">',
          '        <NTabPane name="inner-missing-key" />',
          "      </NTabs>",
          "    </NTabPane>",
          "  </NTabs>",
          "</template>",
          "",
        ].join("\n"),
      });
      const r = run([root]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("src/views/NestedBad.vue:5");
    });

    it("Vue SFC 解析失败 → fail loud", () => {
      const root = makeFixture({
        "src/views/Broken.vue": "<template><div><unclosed></div></template>\n",
      });
      const r = run([root]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("SFC 解析失败");
    });
  });

  describe("规则 3：Intl.NumberFormat 仅允许 @ledger/money", () => {
    it("packages/money/src 外构造 Intl.NumberFormat（TS 与 Vue script/template）→ 失败", () => {
      const tsRoot = makeFixture({
        "src/utils/badFormat.ts": 'export const fmt = new Intl.NumberFormat("zh-CN");\n',
      });
      const tsRes = run([tsRoot]);
      expect(tsRes.status).toBe(1);
      expect(tsRes.output).toContain("src/utils/badFormat.ts:1");
      expect(tsRes.output).toContain("intl-number-format");

      const vueRoot = makeFixture({
        "src/views/BadFormat.vue": [
          "<template>",
          '  <div>{{ Intl.NumberFormat("en-US").format(12) }}</div>',
          "</template>",
          "",
        ].join("\n"),
      });
      const vueRes = run([vueRoot]);
      expect(vueRes.status).toBe(1);
      expect(vueRes.output).toContain("src/views/BadFormat.vue:2");
    });

    it("packages/money/src 内构造、测试文件、注释与普通字符串字面量 → 通过", () => {
      const root = makeFixture({
        "packages/money/src/index.ts": 'export const fmt = new Intl.NumberFormat("zh-CN");\n',
        "src/__tests__/money.test.ts": 'export const fmt = new Intl.NumberFormat("en-US");\n',
        "src/utils/safe.ts": [
          '// new Intl.NumberFormat("zh-CN")',
          '/* Intl.NumberFormat("en-US") */',
          'export const docHint = "Intl.NumberFormat";',
          "",
        ].join("\n"),
        "src/views/Safe.vue": [
          "<template>",
          "  <!-- new Intl.NumberFormat('zh-CN') -->",
          "  <div>ok</div>",
          "</template>",
          "",
        ].join("\n"),
      });
      const r = run([root]);
      expect(r.status).toBe(0);
    });
  });

  describe("规则 4：localStorage / sessionStorage 仅允许 @ledger/storage 与 @ledger/test-support", () => {
    it("允许包外访问 localStorage / sessionStorage（含模板插值与模板表达式）→ 失败", () => {
      const lsRoot = makeFixture({
        "src/stores/badLocal.ts": 'export const k = localStorage.getItem("k");\n',
      });
      const lsRes = run([lsRoot]);
      expect(lsRes.status).toBe(1);
      expect(lsRes.output).toContain("src/stores/badLocal.ts:1");
      expect(lsRes.output).toContain("storage-access");

      const ssRoot = makeFixture({
        "packages/utils/src/badSession.ts":
          "export const clear = () => globalThis.sessionStorage.clear();\n",
      });
      const ssRes = run([ssRoot]);
      expect(ssRes.status).toBe(1);
      expect(ssRes.output).toContain("packages/utils/src/badSession.ts:1");

      const tplInterpRoot = makeFixture({
        "src/utils/badTemplateExpr.ts": 'export const msg = `v=${localStorage.getItem("v")}`;\n',
      });
      expect(run([tplInterpRoot]).status).toBe(1);

      const vueExprRoot = makeFixture({
        "src/views/BadStorage.vue":
          '<template><button @click="sessionStorage.clear()">x</button></template>\n',
      });
      const vueRes = run([vueExprRoot]);
      expect(vueRes.status).toBe(1);
      expect(vueRes.output).toContain("src/views/BadStorage.vue:1");
    });

    it("packages/storage/src、packages/test-support/src、测试文件、HTML/JS 注释与普通字符串 → 通过", () => {
      const root = makeFixture({
        "packages/storage/src/index.ts":
          "export const read = (k: string) => localStorage.getItem(k) ?? sessionStorage.getItem(k);\n",
        "packages/test-support/src/setup.ts": "localStorage.clear();\nsessionStorage.clear();\n",
        "src/__tests__/storage.test.ts": 'localStorage.setItem("a", "1");\n',
        "src/settings/UpdateSettings.vue": [
          "<template>",
          "  <!-- 自动检查开关：轻量设置项（真源 localStorage，后端持运行期镜像） -->",
          "  <div>ok</div>",
          "</template>",
          '<script setup lang="ts">',
          "// localStorage.getItem('commented')",
          "/* sessionStorage.clear() */",
          'const label = "localStorage and sessionStorage";',
          "</script>",
          "",
        ].join("\n"),
      });
      const r = run([root]);
      expect(r.status).toBe(0);
    });
  });

  describe("规则 5：info 色字面量 #2080f0 / rgba(32,128,240) 仅允许登记豁免（issue #2265）", () => {
    it("非豁免源码持有 info 色字面量（hex 大小写不敏感与 rgba 形态）→ 失败", () => {
      const hexRoot = makeFixture({
        "src/views/BadHex.ts": 'export const c = "#2080F0";\n',
      });
      const hexRes = run([hexRoot]);
      expect(hexRes.status).toBe(1);
      expect(hexRes.output).toContain("src/views/BadHex.ts:1");
      expect(hexRes.output).toContain("info-color-literal");

      const rgbaRoot = makeFixture({
        "src/views/BadRgba.ts": 'export const c = "rgba(32, 128, 240, 0.5)";\n',
      });
      const rgbaRes = run([rgbaRoot]);
      expect(rgbaRes.status).toBe(1);
      expect(rgbaRes.output).toContain("info-color-literal");
    });

    it("登记豁免文件、注释提及、字面量派生引用 → 通过", () => {
      const root = makeFixture({
        "packages/theme/src/semantic-colors.ts":
          'export const refund = { light: "#2080f0", dark: "#63a8f2" };\n',
        "packages/utils/src/category-chart.ts": 'export const PALETTE = ["#2080f0"];\n',
        "src/views/Derived.ts": [
          "// 此处曾用 #2080f0，改走派生",
          'import { INFO_COLOR_FALLBACK } from "@ledger/theme/design-tokens";',
          "export const c = INFO_COLOR_FALLBACK;",
          "",
        ].join("\n"),
      });
      const r = run([root]);
      expect(r.status).toBe(0);
    });
  });
});
