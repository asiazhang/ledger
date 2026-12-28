import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEEP_MODULE_BOUNDARIES,
  FORBIDDEN_UPWARD_IMPORTS,
  NSH_UI_SRC_DIRS,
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

    it("PACKAGES 生产登记表与已落位 4 包全等", () => {
      expect(PACKAGES).toEqual([
        {
          name: "@ledger/types",
          dir: "packages/types",
          deps: [],
          note: expect.any(String),
        },
        {
          name: "@ledger/i18n",
          dir: "packages/i18n",
          deps: [],
          note: expect.any(String),
        },
        {
          name: "@ledger/theme",
          dir: "packages/theme",
          deps: ["@ledger/types"],
          note: expect.any(String),
        },
        {
          name: "@ledger/utils",
          dir: "packages/utils",
          deps: ["@ledger/types"],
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

  describe("src 目录登记与 kebab-case 命名（#2733）", () => {
    it("登记表固化 #2733 目标目录集（含保留复数的 views/accounts）", () => {
      expect(NSH_UI_SRC_DIRS).toEqual([
        "apps/nsh-ui/src/cross-book",
        "apps/nsh-ui/src/savings-goal",
        "apps/nsh-ui/src/investment",
        "apps/nsh-ui/src/views/physical-asset",
        "apps/nsh-ui/src/views/item",
        "apps/nsh-ui/src/views/loan",
        "apps/nsh-ui/src/views/policy",
        "apps/nsh-ui/src/views/transaction",
        "apps/nsh-ui/src/views/accounts",
      ]);
    });

    it("删除即变红：登记的 src 目录缺失（改名/漂移）即红", () => {
      const r = run(fixtureRepo({ omitNshUiSrcDirs: ["apps/nsh-ui/src/views/loan"] }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("src 目录登记");
      expect(r.output).toContain("apps/nsh-ui/src/views/loan");
    });

    it("src/ 或 src/views/ 下出现驼峰目录名即红", () => {
      const args = fixtureRepo({});
      mkdirSync(join(args[0] as string, "apps/nsh-ui/src/crossBook"), { recursive: true });
      const r = run(args);
      expect(r.status).toBe(1);
      expect(r.output).toContain("src 目录命名");
      expect(r.output).toContain("apps/nsh-ui/src/crossBook");
    });
  });

  describe("规则⑥：上行引用禁令登记册（#1156 设立 / #1314 收缩）", () => {
    it("登记表与已固化约束全等（#1314 后为空集）", () => {
      expect(FORBIDDEN_UPWARD_IMPORTS).toEqual([]);
    });
  });
});

describe("规则⑦与⑧：Vue 壳退役后已清空（#2711）", () => {
  it("DEEP_MODULE_BOUNDARIES 与 STORES_CLOSED_SET 均已归空", () => {
    expect(DEEP_MODULE_BOUNDARIES).toEqual([]);
    expect(STORES_CLOSED_SET).toEqual([]);
  });
});
