import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { NSH_UI_SRC_DIRS } from "./check-frontend-structure.ts";
import { cleanupFixtureRepos, fixtureRepo } from "./check-frontend-structure.fixture.ts";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-frontend-structure.ts");
const run = (args: string[]) => runGateScript(script, args);

afterAll(() => {
  cleanupFixtureRepos();
});

describe("check-frontend-structure（前端结构守门）", () => {
  it("真实仓库默认通过：登记目录与磁盘全等（#2762 验收）", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("前端结构守门");
  });

  it("夹具最小绿：登记目录齐全即通过", () => {
    const r = run(fixtureRepo({}));
    expect(r.status).toBe(0);
    expect(r.output).toContain(`src 目录登记 ${NSH_UI_SRC_DIRS.length} 项`);
  });

  describe("src 目录登记与 kebab-case 命名（#2733）", () => {
    it("登记表固化全部 19 个业务目录（统一位于 views/ 下，含保留复数的 views/accounts）", () => {
      expect(NSH_UI_SRC_DIRS).toEqual([
        "apps/nsh-ui/src/views/accounts",
        "apps/nsh-ui/src/views/ai",
        "apps/nsh-ui/src/views/budget",
        "apps/nsh-ui/src/views/categories",
        "apps/nsh-ui/src/views/cross-book",
        "apps/nsh-ui/src/views/dashboard",
        "apps/nsh-ui/src/views/investment",
        "apps/nsh-ui/src/views/item",
        "apps/nsh-ui/src/views/loan",
        "apps/nsh-ui/src/views/merchants",
        "apps/nsh-ui/src/views/pension",
        "apps/nsh-ui/src/views/physical-asset",
        "apps/nsh-ui/src/views/policy",
        "apps/nsh-ui/src/views/reports",
        "apps/nsh-ui/src/views/savings-goal",
        "apps/nsh-ui/src/views/scheduled",
        "apps/nsh-ui/src/views/search",
        "apps/nsh-ui/src/views/settings",
        "apps/nsh-ui/src/views/transaction",
      ]);
    });

    it("删除即变红：登记的 src 目录缺失（改名/漂移）即红", () => {
      const r = run(fixtureRepo({ omitNshUiSrcDirs: ["apps/nsh-ui/src/views/loan"] }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("src 目录登记");
      expect(r.output).toContain("apps/nsh-ui/src/views/loan");
    });

    it("删除即变红：本次迁入 views/ 的 budget 目录缺失即红", () => {
      const r = run(fixtureRepo({ omitNshUiSrcDirs: ["apps/nsh-ui/src/views/budget"] }));
      expect(r.status).toBe(1);
      expect(r.output).toContain("apps/nsh-ui/src/views/budget");
    });

    it("src/ 或 src/views/ 下出现驼峰目录名即红", () => {
      const args = fixtureRepo({});
      mkdirSync(join(args[0] as string, "apps/nsh-ui/src/views/crossBook"), { recursive: true });
      const r = run(args);
      expect(r.status).toBe(1);
      expect(r.output).toContain("src 目录命名");
      expect(r.output).toContain("apps/nsh-ui/src/views/crossBook");
    });
  });
});
