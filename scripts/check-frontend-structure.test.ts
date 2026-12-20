import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEEP_MODULE_BOUNDARIES,
  FORBIDDEN_UPWARD_IMPORTS,
  PACKAGES,
  STORES_CLOSED_SET,
} from "./check-frontend-structure.ts";
import {
  cleanupFixtureRepos,
  fixtureRepo,
  type FixtureEntry,
} from "./check-frontend-structure.fixture.ts";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-frontend-structure.ts");
const run = (args: string[]) => runGateScript(script, args);

afterAll(() => {
  cleanupFixtureRepos();
});

function writePackageManifest(root: string, dir: string, pkg: Record<string, unknown>): void {
  writeFileSync(join(root, dir, "package.json"), JSON.stringify(pkg, null, 2));
}

function writeSource(root: string, rel: string, source: string): void {
  const abs = join(root, ...rel.split("/"));
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, source);
}

describe("check-frontend-structure（前端 workspace 结构守门）", () => {
  it("真实仓库默认通过：登记成员与磁盘全等的骨架绿（#1149 验收；#1150 起有首个成员）", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("前端结构守门");
  });

  it("夹具最小绿：glob 声明 + 空成员 + 接线齐全", () => {
    const r = run(fixtureRepo({ manifest: [] }));
    expect(r.status).toBe(0);
    expect(r.output).toContain("成员登记 0 个");
  });

  describe("规则①：成员登记（磁盘 ↔ PACKAGES 双向全等）", () => {
    it("删除即变红：packages/ 下新建成员目录不登记即红", () => {
      const r = run(fixtureRepo({ memberDirs: ["unregistered"] }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("成员登记");
      expect(r.output).toContain("packages/unregistered");
    });

    it("登记表与磁盘双向：登记目录不存在即红（清单漂移 fail loud）", () => {
      const entry: FixtureEntry = {
        name: "@ledger/ui",
        dir: "packages/ui",
        deps: [],
        note: "夹具",
      };
      const r = run(fixtureRepo({ manifest: [entry] }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("清单漂移");
      expect(r.output).toContain("packages/ui");
    });

    it("登记名与包清单 name 不一致即红", () => {
      const entry: FixtureEntry = {
        name: "@ledger/ui",
        dir: "packages/ui",
        deps: [],
        note: "夹具",
      };
      const args = fixtureRepo({ memberDirs: ["ui"], manifest: [entry] });
      const root = args[0] as string;
      writePackageManifest(root, "packages/ui", { name: "@ledger/other" });
      const r = run(args);
      expect(r.status).toBe(1);
      expect(r.output).toContain("不一致");
    });

    it("pnpm-workspace.yaml 缺 packages/* 声明即红（workspace 骨架）", () => {
      const r = run(fixtureRepo({ yamlGlob: false }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("未以 glob 声明");
    });
  });

  describe("规则②：包依赖方向（方向表逐票补充）", () => {
    function twoPackages(aDeps: string[], aManifestDeps: Record<string, string>): string[] {
      const manifest: FixtureEntry[] = [
        { name: "@ledger/a", dir: "packages/a", deps: aDeps, note: "夹具 a" },
        { name: "@ledger/b", dir: "packages/b", deps: [], note: "夹具 b" },
      ];
      const args = fixtureRepo({ memberDirs: ["a", "b"], manifest });
      const root = args[0] as string;
      writePackageManifest(root, "packages/a", {
        name: "@ledger/a",
        dependencies: aManifestDeps,
      });
      writePackageManifest(root, "packages/b", { name: "@ledger/b" });
      return args;
    }

    it("依赖未登记包即红", () => {
      const manifest: FixtureEntry[] = [
        { name: "@ledger/a", dir: "packages/a", deps: [], note: "夹具 a" },
      ];
      const args = fixtureRepo({ memberDirs: ["a"], manifest });
      const root = args[0] as string;
      writePackageManifest(root, "packages/a", {
        name: "@ledger/a",
        dependencies: { "@ledger/ghost": "workspace:*" },
      });
      const r = run(args);
      expect(r.status).toBe(1);
      expect(r.output).toContain("依赖未登记包");
    });

    it("依赖不在方向表内即红（方向表为空表）", () => {
      const r = run(twoPackages([], { "@ledger/b": "workspace:*" }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("不在其方向表内");
    });

    it("方向表放行该边即绿", () => {
      const args = twoPackages(["@ledger/b"], { "@ledger/b": "workspace:*" });
      writeSource(
        args[0] as string,
        "packages/a/src/x.ts",
        "import { y } from '@ledger/b'\nexport { y }\n",
      );
      const r = run(args);
      expect(r.status).toBe(0);
    });

    it("devDependencies 同受方向表约束（包间测试边也是真实边界）", () => {
      const args = twoPackages([], {});
      const root = args[0] as string;
      writePackageManifest(root, "packages/a", {
        name: "@ledger/a",
        devDependencies: { "@ledger/b": "workspace:*" },
      });
      const r = run(args);
      expect(r.status).toBe(1);
      expect(r.output).toContain("不在其方向表内");
    });

    it("消费方声明边：包内源码 import 兄弟包而四类依赖均未声明即红（幽灵 import，issue #1470）", () => {
      const args = twoPackages(["@ledger/b"], {});
      const root = args[0] as string;
      writeSource(root, "packages/a/src/x.ts", "import { y } from '@ledger/b'\nexport { y }\n");
      const r = run(args);
      expect(r.status).toBe(1);
      expect(r.output).toContain("消费方声明边");
      expect(r.output).toContain("packages/a/src/x.ts:1");
      expect(r.output).toContain("@ledger/b");
      expect(r.output).toContain("dependencies");
    });

    it("反向核对：方向表登记的边无实际消费即红（全等须双向可证伪，issue #1470）", () => {
      const args = twoPackages(["@ledger/b"], { "@ledger/b": "workspace:*" });
      writeSource(
        args[0] as string,
        "packages/a/src/x.ts",
        "import { local } from './local'\nexport { local }\n",
      );
      const r = run(args);
      expect(r.status).toBe(1);
      expect(r.output).toContain("未实际消费");
      expect(r.output).toContain("@ledger/b");
    });

    it("测试边经 devDependencies 声明同样算已声明（dev 边仍受规则⑤约束，issue #1470）", () => {
      const args = twoPackages(["@ledger/b"], {});
      const root = args[0] as string;
      writePackageManifest(root, "packages/a", {
        name: "@ledger/a",
        devDependencies: { "@ledger/b": "workspace:*" },
      });
      writeSource(
        root,
        "packages/a/src/__tests__/x.test.ts",
        "import { y } from '@ledger/b'\nexport { y }\n",
      );
      const r = run(args);
      expect(r.status).toBe(0);
    });
  });

  describe("规则③：跨包引用形态（@ledger/* 包名，禁 @/ 与相对穿越）", () => {
    function packageWithSource(source: string): string[] {
      const manifest: FixtureEntry[] = [
        { name: "@ledger/a", dir: "packages/a", deps: [], note: "夹具 a" },
      ];
      const args = fixtureRepo({ memberDirs: ["a"], manifest });
      const root = args[0] as string;
      mkdirSync(join(root, "packages/a/src"), { recursive: true });
      writeFileSync(join(root, "packages/a/src/x.ts"), source);
      writePackageManifest(root, "packages/a", { name: "@ledger/a" });
      return args;
    }

    it("@/ 别名即红，定位文件与行号", () => {
      const r = run(
        packageWithSource("import { helper } from '@/lib/format'\nexport { helper }\n"),
      );
      expect(r.status).toBe(1);
      expect(r.output).toContain("@/ 别名");
      expect(r.output).toContain("packages/a/src/x.ts:1");
    });

    it("相对路径穿越包边界即红", () => {
      const r = run(packageWithSource("import { x } from '../../other/src/y'\nexport { x }\n"));
      expect(r.status).toBe(1);
      expect(r.output).toContain("相对路径穿越包边界");
      expect(r.output).toContain("packages/a/src/x.ts:1");
    });

    it("包内相对引用绿", () => {
      const r = run(packageWithSource("import { x } from './y'\nexport { x }\n"));
      expect(r.status).toBe(0);
    });

    it("注释中的 import 形态不误报", () => {
      const r = run(packageWithSource("// import { helper } from '@/lib/format'\nexport {}\n"));
      expect(r.status).toBe(0);
    });

    it("字符串里的 // 不吞掉同行其后的 import（掩码须识别字面量，#1471）", () => {
      const r = run(
        packageWithSource(
          "export const url = 'http://example.com'; import { helper } from '@/lib/format'\nexport { helper }\n",
        ),
      );
      expect(r.status).toBe(1);
      expect(r.output).toContain("@/ 别名");
    });

    it("同行多条 import、跨行 from、require()、动态模板字面量与拼接 import 均拦截", () => {
      const cases: Array<[string, string, string]> = [
        [
          "同行第二条 import",
          "import { a } from './local'; import { b } from '@/lib/format'\nexport { a, b }\n",
          "@/ 别名",
        ],
        [
          "跨行 from",
          "import {\n  helper,\n} from\n  '@/lib/format'\nexport { helper }\n",
          "@/ 别名",
        ],
        ["跨行动态 import", "export const load = () => import(\n  '@/lib/format'\n)\n", "@/ 别名"],
        ["require()", "export const m = require('@/lib/format')\n", "@/ 别名"],
        ["静态模板字面量 import", "export const load = () => import(`@/lib/format`)\n", "@/ 别名"],
        [
          "模板插值非包内 import",
          "export const load = (x: string) => import(`@ledger/${x}`)\n",
          "不可静态解析的动态 import",
        ],
        [
          "模板插值带 .. 穿越",
          "export const load = (x: string) => import(`./../${x}`)\n",
          "不可静态解析的动态 import",
        ],
        [
          "字符串拼接动态 import",
          "export const load = () => import('@ledger/' + 'other')\n",
          "不可静态解析的动态 import",
        ],
        [
          "拼接子路径试图绕过深导入",
          "export const load = () => import('@ledger/types' + '/secret')\n",
          "不可静态解析的动态 import",
        ],
        [
          "变量动态 import",
          "const target = '@ledger/other'\nexport const load = () => import(target)\n",
          "不可静态解析的动态 import",
        ],
      ];
      for (const [label, source, expected] of cases) {
        const r = run(packageWithSource(source));
        expect(r.status, `${label} 应拦截`).toBe(1);
        expect(r.output, `${label} 输出应含 ${expected}`).toContain(expected);
      }
    });

    it("包内相对模板插值动态 import 放行（无 .. 穿越）", () => {
      const r = run(
        packageWithSource(
          "export const load = (loc: string) => import(`./locales/${loc}/index.ts`)\n",
        ),
      );
      expect(r.status).toBe(0);
    });
  });

  describe("规则④：深导入禁令（跨包引用必须命中 exports 入口）", () => {
    function deepImportFixture(
      importSpec: string,
      exportsField: Record<string, unknown> | string,
    ): string[] {
      const manifest: FixtureEntry[] = [
        { name: "@ledger/a", dir: "packages/a", deps: ["@ledger/b"], note: "夹具 a" },
        { name: "@ledger/b", dir: "packages/b", deps: [], note: "夹具 b" },
      ];
      const args = fixtureRepo({ memberDirs: ["a", "b"], manifest });
      const root = args[0] as string;
      mkdirSync(join(root, "packages/a/src"), { recursive: true });
      writeFileSync(
        join(root, "packages/a/src/x.ts"),
        `import { y } from '${importSpec}'\nexport { y }\n`,
      );
      writePackageManifest(root, "packages/a", {
        name: "@ledger/a",
        dependencies: { "@ledger/b": "workspace:*" },
      });
      writePackageManifest(root, "packages/b", { name: "@ledger/b", exports: exportsField });
      return args;
    }

    it("深导入命中 exports 精确键绿", () => {
      const r = run(
        deepImportFixture("@ledger/b/sub", { ".": "./src/index.ts", "./sub": "./src/sub.ts" }),
      );
      expect(r.status).toBe(0);
    });

    it("深导入未命中 exports 入口即红", () => {
      const r = run(
        deepImportFixture("@ledger/b/other", { ".": "./src/index.ts", "./sub": "./src/sub.ts" }),
      );
      expect(r.status).toBe(1);
      expect(r.output).toContain("深导入禁令");
      expect(r.output).toContain("@ledger/b/other");
    });

    it("exports 字符串形态（仅暴露 .）不接受深导入", () => {
      const r = run(deepImportFixture("@ledger/b/sub", "./src/index.ts"));
      expect(r.status).toBe(1);
      expect(r.output).toContain("深导入禁令");
    });

    it("包名整引（无子路径）不受 exports 约束绿", () => {
      const r = run(deepImportFixture("@ledger/b", { "./sub": "./src/sub.ts" }));
      expect(r.status).toBe(0);
    });

    it("exports ./* 通配放行目录级深导入绿", () => {
      const r = run(deepImportFixture("@ledger/b/sub", { "./*": "./src/*.ts" }));
      expect(r.status).toBe(0);
    });
  });

  describe("夹具登记表注入接缝（arg2）", () => {
    it("畸形 JSON fail loud 不栈爆", () => {
      const args = fixtureRepo({});
      const manifestPath = join(args[0] as string, "broken.json");
      writeFileSync(manifestPath, "{not json");
      const r = run([args[0] as string, manifestPath]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("夹具登记表不可解析");
    });

    it("非数组 JSON fail loud", () => {
      const args = fixtureRepo({});
      const manifestPath = join(args[0] as string, "not-array.json");
      writeFileSync(manifestPath, '{"name": "x"}');
      const r = run([args[0] as string, manifestPath]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("须为 JSON 数组");
    });

    it("PACKAGES 生产登记表与已落位包全等（#1150/#1151/#1152/#1153/#1154/#1155/#1315/#1317/#1318/#1319/#1320/#1321/#1322/#1678 抽包落位；#1354 测试边同步）", () => {
      expect(PACKAGES).toEqual([
        {
          name: "@ledger/types",
          dir: "packages/types",
          deps: [],
          note: expect.any(String),
        },
        {
          name: "@ledger/api",
          dir: "packages/api",
          deps: ["@ledger/types"],
          note: expect.any(String),
        },
        {
          name: "@ledger/storage",
          dir: "packages/storage",
          deps: [],
          note: expect.any(String),
        },
        {
          name: "@ledger/i18n",
          dir: "packages/i18n",
          deps: ["@ledger/storage"],
          note: expect.any(String),
        },
        {
          name: "@ledger/money",
          dir: "packages/money",
          deps: ["@ledger/types", "@ledger/i18n"],
          note: expect.any(String),
        },
        {
          name: "@ledger/test-support",
          dir: "packages/test-support",
          deps: ["@ledger/types"],
          testSupport: true,
          note: expect.any(String),
        },
        {
          name: "@ledger/modal-intent",
          dir: "packages/modal-intent",
          deps: [],
          note: expect.any(String),
        },
        {
          name: "@ledger/row-context-menu",
          dir: "packages/row-context-menu",
          deps: [],
          note: expect.any(String),
        },
        {
          name: "@ledger/theme",
          dir: "packages/theme",
          deps: ["@ledger/types", "@ledger/money"],
          note: expect.any(String),
        },
        {
          name: "@ledger/utils",
          dir: "packages/utils",
          deps: ["@ledger/types", "@ledger/storage", "@ledger/i18n", "@ledger/money"],
          note: expect.any(String),
        },
        {
          name: "@ledger/field-errors",
          dir: "packages/field-errors",
          deps: ["@ledger/utils"],
          note: expect.any(String),
        },
        {
          name: "@ledger/window-tier",
          dir: "packages/window-tier",
          deps: ["@ledger/test-support"],
          note: expect.any(String),
        },
        {
          name: "@ledger/latest-wins",
          dir: "packages/latest-wins",
          deps: [],
          note: expect.any(String),
        },
        {
          name: "@ledger/loadable",
          dir: "packages/loadable",
          deps: ["@ledger/latest-wins", "@ledger/utils", "@ledger/test-support"],
          note: expect.any(String),
        },
        {
          name: "@ledger/scheduled-plan-list",
          dir: "packages/scheduled-plan-list",
          deps: [
            "@ledger/api",
            "@ledger/i18n",
            "@ledger/loadable",
            "@ledger/test-support",
            "@ledger/types",
            "@ledger/utils",
          ],
          note: expect.any(String),
        },
        {
          name: "@ledger/transaction-modal-state",
          dir: "packages/transaction-modal-state",
          deps: [
            "@ledger/modal-intent",
            "@ledger/api",
            "@ledger/i18n",
            "@ledger/latest-wins",
            "@ledger/types",
            "@ledger/utils",
            "@ledger/test-support",
          ],
          note: expect.any(String),
        },
        {
          name: "@ledger/ui-kit",
          dir: "packages/ui-kit",
          deps: ["@ledger/utils", "@ledger/i18n", "@ledger/window-tier", "@ledger/test-support"],
          note: expect.any(String),
        },
        {
          name: "@ledger/mock-backend",
          dir: "packages/mock-backend",
          deps: ["@ledger/loadable", "@ledger/types"],
          note: expect.any(String),
        },
      ]);
    });
  });

  describe("规则⑤：测试支持纯净性（testSupport 包仅 devDependency 消费，#1152）", () => {
    function testSupportArgs(
      consumerManifest: Record<string, unknown>,
      memberManifest: Record<string, unknown> = { name: "@ledger/ts", devDependencies: {} },
    ): string[] {
      const args = fixtureRepo({
        manifest: [
          { name: "@ledger/ts", dir: "packages/ts", deps: [], testSupport: true, note: "夹具" },
        ],
        memberDirs: ["ts"],
      });
      const root = args[0] as string;
      writePackageManifest(root, "packages/ts", memberManifest);
      writePackageManifest(root, ".", consumerManifest);
      return args;
    }

    it("删除即变红：根包 dependencies 出现测试支持包即红（生产依赖图零测试支持）", () => {
      const r = run(testSupportArgs({ dependencies: { "@ledger/ts": "workspace:*" } }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("测试支持纯净性");
      expect(r.output).toContain("根包（应用壳）");
      expect(r.output).toContain("devDependencies");
    });

    it("peerDependencies 出现测试支持包同样红（dev 是唯一合法通道）", () => {
      const r = run(testSupportArgs({ peerDependencies: { "@ledger/ts": "workspace:*" } }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("测试支持纯净性");
    });

    it("测试支持包自身 dependencies 非空即红（零生产依赖）", () => {
      const r = run(
        testSupportArgs(
          {},
          {
            name: "@ledger/ts",
            dependencies: { "some-runtime": "^1.0.0" },
            devDependencies: {},
          },
        ),
      );
      expect(r.status).toBe(1);
      expect(r.output).toContain("自身 dependencies 非空");
    });

    it("经 devDependencies 消费且自身零生产依赖即绿", () => {
      const r = run(testSupportArgs({ devDependencies: { "@ledger/ts": "workspace:*" } }));
      expect(r.status).toBe(0);
    });
  });

  describe("规则⑥：上行引用禁令登记册（#1156 设立 / #1314 收缩）", () => {
    it("登记表与已固化约束全等（#1314 后为空集）", () => {
      expect(FORBIDDEN_UPWARD_IMPORTS).toEqual([]);
    });
  });
});

describe("规则⑦：深模块边界登记表（#1323 / ADR-0118 决策 7）", () => {
  it("删除规则登记项即变红：登记表与已固化边界全等（TransactionFilter → src/views；#1308 起 useInstrumentSearch → src/investment）", () => {
    expect(DEEP_MODULE_BOUNDARIES).toEqual([
      {
        module: "src/transaction/useTransactionFilter.ts",
        allowedConsumers: ["src/views"],
        note: expect.any(String),
      },
      {
        module: "src/investment/useInstrumentSearch.ts",
        allowedConsumers: ["src/investment"],
        note: expect.any(String),
      },
    ]);
  });

  it("夹具绿基线自足：全部登记模块文件在夹具内就位（#1435：登记表迭代创建，登记项增长夹具零编辑）", () => {
    const args = fixtureRepo({ manifest: [] });
    for (const entry of DEEP_MODULE_BOUNDARIES) {
      expect(
        existsSync(join(args[0] as string, ...entry.module.split("/"))),
        `夹具缺登记模块：${entry.module}`,
      ).toBe(true);
    }
  });

  it("白名单内消费绿（src/views 消费面：TransactionsView / ReportsView 形态）", () => {
    const args = fixtureRepo({ manifest: [] });
    writeSource(
      args[0] as string,
      "src/views/TransactionsView.vue",
      "<script setup lang=\"ts\">\nimport { useTransactionFilter } from '@/transaction/useTransactionFilter'\n</script>\n",
    );
    const r = run(args);
    expect(r.status).toBe(0);
  });

  it("白名单外消费即红：报告消费方文件、行号、被消费模块与白名单（失败信息可读）", () => {
    const args = fixtureRepo({ manifest: [] });
    const root = args[0] as string;
    writeSource(
      root,
      "src/components/FilterPanel.vue",
      "<script setup lang=\"ts\">\nimport { useTransactionFilter } from '@/transaction/useTransactionFilter'\n</script>\n",
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("深模块边界");
    expect(r.output).toContain("src/components/FilterPanel.vue:2");
    expect(r.output).toContain("src/transaction/useTransactionFilter.ts");
    expect(r.output).toContain("src/views");
  });

  it("相对路径形态同样命中（解析落点比对，非仅 @/ 别名文本）", () => {
    const args = fixtureRepo({ manifest: [] });
    writeSource(
      args[0] as string,
      "src/components/Drilldown.vue",
      "import { useTransactionFilter } from '../transaction/useTransactionFilter'\nexport { useTransactionFilter }\n",
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("深模块边界");
    expect(r.output).toContain("src/components/Drilldown.vue:1");
  });

  it("测试文件消费放行（单测引用被测对象是天然形态，白名单表达生产消费面）", () => {
    const args = fixtureRepo({ manifest: [] });
    writeSource(
      args[0] as string,
      "src/__tests__/useTransactionFilter.test.ts",
      "import { useTransactionFilter } from '@/transaction/useTransactionFilter'\nit('smoke', () => {})\n",
    );
    const r = run(args);
    expect(r.status).toBe(0);
  });

  it("注释中的 import 形态不误报（复用注释掩码机制）", () => {
    const args = fixtureRepo({ manifest: [] });
    writeSource(
      args[0] as string,
      "src/components/Legacy.vue",
      "<script setup lang=\"ts\">\n// import { useTransactionFilter } from '@/transaction/useTransactionFilter'\n</script>\n",
    );
    const r = run(args);
    expect(r.status).toBe(0);
  });

  it("登记模块文件不存在即红（模块改名/删除后拒绝规则静默失效，同规则⑥形制）", () => {
    const r = run(fixtureRepo({ manifest: [], omitModule: true }));
    expect(r.status).toBe(1);
    expect(r.output).toContain("深模块边界");
    expect(r.output).toContain("登记模块不存在");
  });
});

describe("规则⑧：src/stores 四文件闭集（issue #2234）", () => {
  it("闭集登记表与四文件全等", () => {
    expect(STORES_CLOSED_SET).toEqual([
      "app.ts",
      "reference.ts",
      "render-errors.ts",
      "sidebar-order.ts",
    ]);
  });

  it("src/stores/ 出现未登记文件即红并提示归入 src/<domain>/", () => {
    const args = fixtureRepo({ manifest: [] });
    writeSource(
      args[0] as string,
      "src/stores/budget.ts",
      "export const useBudgetStore = () => {}\n",
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("src/stores/budget.ts");
    expect(r.output).toContain("src/<domain>/");
  });

  it("src/stores/ 出现子目录即红并提示归入 src/<domain>/", () => {
    const args = fixtureRepo({ manifest: [] });
    mkdirSync(join(args[0] as string, "src", "stores", "pension"), { recursive: true });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("src/stores/pension/");
    expect(r.output).toContain("src/<domain>/");
  });

  it("src/stores/ 缺失已登记文件即红（清单漂移 fail loud）", () => {
    const args = fixtureRepo({ manifest: [] });
    rmSync(join(args[0] as string, "src", "stores", "render-errors.ts"));
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("src/stores/render-errors.ts");
  });

  it("src/stores/ 目录不存在即红（清单漂移 fail loud）", () => {
    const args = fixtureRepo({ manifest: [] });
    rmSync(join(args[0] as string, "src", "stores"), { recursive: true, force: true });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("src/stores");
  });
});
