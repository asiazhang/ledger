import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bucketForPath, selectForPaths } from "./change-scope.ts";
import { GATE_MOUNTS } from "./gate-mounts.ts";

const repoRoot = process.cwd();

const FRONTEND_GATES = [
  "frontend-build",
  "vue-tsc",
  "vue-tsc-scripts",
  "oxlint",
  "oxfmt",
  "check-commands",
  "check-versions",
  "check-frontend-structure",
  "check-eastmoney-residue",
  "check-style-blocks",
  "check-i18n-keys",
  "check-dialog-forms",
  "check-test-stubs",
  "check-async-guards",
  "check-ui-guards",
  "check-comment-gate",
];

const BACKEND_GATES = [
  "clippy",
  "cargo-check-infra",
  "cargo-fmt",
  "rustdoc-infra",
  "check-commands",
  "check-versions",
  "check-structure",
  "check-infra-dml",
  "check-invariants",
  "check-eastmoney-residue",
  "check-csp",
  "check-background-services",
  "check-test-support",
  "test-exec-check",
  "check-comment-gate",
];

function runSelectorJson(args: string[], cwd: string) {
  const result = spawnSync("bun", [join(repoRoot, "scripts", "change-scope.ts"), ...args], {
    cwd,
    encoding: "utf8",
  });
  expect(result.status, `选择器退出码异常：${result.stderr ?? ""}`).toBe(0);
  return JSON.parse(result.stdout ?? "{}") as {
    buckets: string[];
    gates: string[];
    full: boolean;
  };
}

describe("按变动选跑选择器（issue #2393 删除即变红场景）", () => {
  it("场景1：纯前端路径只选前端门，不含后端工具链门", () => {
    const selection = selectForPaths(["src/components/Foo.vue"]);
    expect(selection.full).toBe(false);
    expect(selection.buckets).toEqual(["frontend"]);
    expect(selection.gates).toEqual(FRONTEND_GATES);
    expect(selection.gates).not.toContain("clippy");
    expect(selection.gates).not.toContain("check-structure");
    expect(selection.gates).not.toContain("check-docs");
    expect(selection.gates).not.toContain("bun-test-scripts");
  });

  it("场景2：纯后端路径只选后端门，含后端扫描门、不含 vue-tsc", () => {
    const selection = selectForPaths(["src-tauri/crates/accounts/src/lib.rs"]);
    expect(selection.full).toBe(false);
    expect(selection.buckets).toEqual(["backend"]);
    expect(selection.gates).toEqual(BACKEND_GATES);
    expect(selection.gates).toContain("check-structure");
    expect(selection.gates).not.toContain("vue-tsc");
    expect(selection.gates).not.toContain("check-frontend-structure");
  });

  it("场景3：纯文档路径只含文档门", () => {
    const selection = selectForPaths(["docs/adr/9999-x.md", "CHANGELOG.md"]);
    expect(selection.full).toBe(false);
    expect(selection.buckets).toEqual(["docs"]);
    expect(selection.gates).toEqual(["check-docs"]);
  });

  it("场景4：IPC 契约单侧变动选入 check-commands 跨桶门", () => {
    expect(selectForPaths(["packages/api/src/index.ts"]).gates).toContain("check-commands");
    expect(selectForPaths(["src-tauri/src/commands/foo.rs"]).gates).toContain("check-commands");
  });

  it("场景5：共享根文件双桶选跑、选跑本体归静态桶集合不拉 backend、入口脚本归 scripts 桶", () => {
    for (const path of [
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "tsconfig.base.json",
    ]) {
      const selection = selectForPaths([path]);
      expect(selection.full, `不应全量回退: ${path}`).toBe(false);
      expect(selection.buckets, `共享根文件应双桶: ${path}`).toEqual(["frontend", "scripts"]);
      expect(selection.gates).toContain("vue-tsc");
      expect(selection.gates).toContain("vue-tsc-scripts");
      expect(selection.gates).not.toContain("clippy");
    }
    for (const path of ["scripts/gate-mounts.ts", "scripts/change-scope.ts"]) {
      const selection = selectForPaths([path]);
      expect(selection.full, `不应全量回退: ${path}`).toBe(false);
      expect(selection.buckets, `静态桶集合: ${path}`).toEqual([
        "frontend",
        "scripts",
        "docs",
        "ci",
      ]);
      expect(selection.buckets, `不含 backend: ${path}`).not.toContain("backend");
      expect(selection.gates.length, `非全量不应含全部登记门: ${path}`).toBeLessThan(
        GATE_MOUNTS.length,
      );
      expect(selection.gates, `静态门应含 bun-test-scripts: ${path}`).toContain("bun-test-scripts");
      expect(selection.gates, `静态门应含 check-structure: ${path}`).toContain("check-structure");
      expect(selection.gates, `不应含 clippy: ${path}`).not.toContain("clippy");
      expect(selection.gates, `不应含 cargo-fmt: ${path}`).not.toContain("cargo-fmt");
    }
    expect(
      selectForPaths(["scripts/change-scope.ts", "src-tauri/crates/accounts/src/lib.rs"]).buckets,
    ).toContain("backend");
    expect(
      selectForPaths(["scripts/gate-mounts.ts", "apps/nsh-ui/ext/ledger-native/src/lib.rs"])
        .buckets,
    ).toContain("backend");
    const buildYmlAlone = selectForPaths([".github/workflows/build.yml"]);
    expect(buildYmlAlone.full).toBe(false);
    expect(buildYmlAlone.buckets).toEqual(["backend", "ci"]);
    expect(buildYmlAlone.gates).toContain("clippy");
    expect(
      selectForPaths(["scripts/change-scope.ts", ".github/workflows/build.yml"]).buckets,
    ).toContain("backend");
    for (const path of ["scripts/check.sh", "scripts/test.sh"]) {
      const selection = selectForPaths([path]);
      expect(selection.full, `不应全量回退: ${path}`).toBe(false);
      expect(selection.buckets, `入口脚本应归 scripts 桶: ${path}`).toEqual(["scripts"]);
      expect(selection.gates).toContain("bun-test-scripts");
    }
  });

  it("场景6：无法归类全量回退，变动集为空无门入选", () => {
    expect(selectForPaths(["totally/unknown.txt"]).full).toBe(true);
    const empty = selectForPaths([]);
    expect(empty.full).toBe(false);
    expect(empty.buckets).toEqual([]);
    expect(empty.gates).toEqual([]);
    expect(bucketForPath(".github/workflows/build.yml")).toBe("ci");
    expect(bucketForPath("scripts/check-structure.ts")).toBe("scripts");
    expect(bucketForPath("docs/contexts/CONTEXT-core.md")).toBe("docs");
    expect(bucketForPath("packages/money/src/index.ts")).toBe("frontend");
  });

  it("场景7：git 基准不可用时 CLI 全量回退且退出码为 0", () => {
    const selection = runSelectorJson(["--base", "no-such-ref-9898", "--json"], repoRoot);
    expect(selection.full).toBe(true);
    expect(selection.gates.length).toBe(GATE_MOUNTS.length);
  });

  it("场景8：本地未跟踪新文件计入变动集", () => {
    const dir = mkdtempSync(join(tmpdir(), "change-scope-"));
    try {
      const git = (args: string[]) => {
        const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
        expect(result.status, `git ${args.join(" ")} 失败：${result.stderr ?? ""}`).toBe(0);
      };
      git(["init", "-b", "main"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "user.name", "test"]);
      writeFileSync(join(dir, "README.md"), "# t\n");
      git(["add", "README.md"]);
      git(["commit", "-m", "init"]);
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "New.vue"), "<template />\n");
      const selection = runSelectorJson(["--json"], dir);
      expect(selection.full).toBe(false);
      expect(selection.buckets).toEqual(["frontend"]);
      expect(selection.gates).toEqual(FRONTEND_GATES);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("场景9：--paths 逐行输出变动路径（供 test.sh 定向前端测试消费）", () => {
    const dir = mkdtempSync(join(tmpdir(), "change-scope-"));
    try {
      const git = (args: string[]) => {
        const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
        expect(result.status, `git ${args.join(" ")} 失败：${result.stderr ?? ""}`).toBe(0);
      };
      git(["init", "-b", "main"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "user.name", "test"]);
      writeFileSync(join(dir, "README.md"), "# t\n");
      git(["add", "README.md"]);
      git(["commit", "-m", "init"]);
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "New.test.ts"), "export {};\n");
      const result = spawnSync("bun", [join(repoRoot, "scripts", "change-scope.ts"), "--paths"], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("src/New.test.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("场景10：仅改测试文件入选 vue-tsc-scripts 门（删 frontend 触发即红，#2525）", () => {
    for (const path of [
      "src/__tests__/app-store.test.ts",
      "packages/money/src/__tests__/money.test.ts",
      "packages/theme/src/__tests__/theme-contract.test.ts",
    ]) {
      const selection = selectForPaths([path]);
      expect(selection.full, `测试文件不应全量回退: ${path}`).toBe(false);
      expect(selection.buckets, `测试文件应归 frontend 桶: ${path}`).toEqual(["frontend"]);
      expect(selection.gates, `测试文件变更应入选 vue-tsc-scripts 门: ${path}`).toContain(
        "vue-tsc-scripts",
      );
      expect(selection.gates, `测试文件变更入选门清单应与前端门全等: ${path}`).toEqual(
        FRONTEND_GATES,
      );
    }
    const scriptsSelection = selectForPaths(["scripts/check-structure.ts"]);
    expect(scriptsSelection.gates).toContain("vue-tsc-scripts");
    expect(scriptsSelection.gates).not.toContain("frontend-build");
  });

  it("场景11：隔离原型归 frontend，nsh-ui 界面仅归 [nsh-ui]（不触发旧 Vue 测试/构建），ext 原生归 [backend, nsh-ui]（#2660 / #2646）", () => {
    for (const path of [
      "prototypes/nsh-tsx-ui-prototype/TransactionsStakeView.tsx",
      "prototypes/nsh-tsx-ui-prototype/TransactionsStake.test.tsx",
      "prototypes/nsh-tsx-ui-prototype/nsh.json",
    ]) {
      const selection = selectForPaths([path]);
      expect(selection.full, `不应全量回退: ${path}`).toBe(false);
      expect(selection.buckets, `应归 frontend 桶且不含 backend: ${path}`).toEqual(["frontend"]);
      expect(selection.gates, `入选门应与前端门全等: ${path}`).toEqual(FRONTEND_GATES);
      expect(selection.gates, `不应含后端工具链门: ${path}`).not.toContain("clippy");
      expect(selection.gates, `不应含后端结构门: ${path}`).not.toContain("check-structure");
      expect(bucketForPath(path), `bucketForPath 应为 frontend: ${path}`).toBe("frontend");
    }
    for (const path of [
      "apps/nsh-ui/App.tsx",
      "apps/nsh-ui/money.ts",
      "apps/nsh-ui/theme.json",
      "apps/nsh-ui/nsh.json",
    ]) {
      const selection = selectForPaths([path]);
      expect(selection.full, `不应全量回退: ${path}`).toBe(false);
      expect(selection.buckets, `应仅归 [nsh-ui] 且不连带 frontend/backend: ${path}`).toEqual([
        "nsh-ui",
      ]);
      expect(selection.gates, `应包含 nsh-cargo-fmt: ${path}`).toContain("nsh-cargo-fmt");
      expect(selection.gates, `应包含 nsh-clippy: ${path}`).toContain("nsh-clippy");
      expect(selection.gates, `应包含 nsh-check: ${path}`).toContain("nsh-check");
      expect(selection.gates, `应包含 check-nsh-ui-isolation: ${path}`).toContain(
        "check-nsh-ui-isolation",
      );
      expect(selection.gates, `应包含 check-nsh-ui-guards: ${path}`).toContain(
        "check-nsh-ui-guards",
      );
      expect(selection.gates, `应包含 check-comment-gate: ${path}`).toContain("check-comment-gate");
      expect(selection.gates, `应包含 oxlint: ${path}`).toContain("oxlint");
      expect(selection.gates, `应包含 oxfmt: ${path}`).toContain("oxfmt");
      expect(selection.gates, `不应含 frontend-build: ${path}`).not.toContain("frontend-build");
      expect(selection.gates, `不应含 vue-tsc: ${path}`).not.toContain("vue-tsc");
      expect(selection.gates, `不应含 vue-tsc-scripts: ${path}`).not.toContain("vue-tsc-scripts");
      expect(selection.gates, `不应含旧前端结构门: ${path}`).not.toContain(
        "check-frontend-structure",
      );
      expect(selection.gates, `不应含后端工具链门: ${path}`).not.toContain("clippy");
      expect(selection.gates, `不应含后端结构门: ${path}`).not.toContain("check-structure");
      expect(bucketForPath(path), `bucketForPath 应为 nsh-ui: ${path}`).toBe("nsh-ui");
    }
    const extSelection = selectForPaths(["apps/nsh-ui/ext/ledger-native/src/lib.rs"]);
    expect(extSelection.full).toBe(false);
    expect(extSelection.buckets).toEqual(["backend", "nsh-ui"]);
    expect(extSelection.gates).toContain("nsh-cargo-fmt");
    expect(extSelection.gates).toContain("nsh-clippy");
    expect(extSelection.gates).toContain("nsh-check");
    expect(extSelection.gates).toContain("check-comment-gate");
    expect(extSelection.gates).toContain("clippy");
    expect(extSelection.gates).not.toContain("vue-tsc");
    expect(extSelection.gates).not.toContain("frontend-build");
    expect(bucketForPath("apps/nsh-ui/ext/ledger-native/src/lib.rs")).toBe("backend");
    expect(bucketForPath("apps/nsh-ui/ext/ledger-native/Cargo.toml")).toBe("backend");
    expect(selectForPaths(["src/components/Foo.vue"]).gates).not.toContain("nsh-check");
  });

  it("场景12：容器异主目录（dubious ownership）下 git diff 仍可正常收集变动路径", () => {
    const dir = mkdtempSync(join(tmpdir(), "change-scope-owner-"));
    try {
      const git = (args: string[]) => {
        const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
        expect(result.status, `git ${args.join(" ")} 失败：${result.stderr ?? ""}`).toBe(0);
      };
      git(["init", "-b", "main"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "user.name", "test"]);
      writeFileSync(join(dir, "README.md"), "# base\n");
      git(["add", "README.md"]);
      git(["commit", "-m", "base"]);
      const baseResult = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" });
      const baseSha = (baseResult.stdout ?? "").trim();
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "App.vue"), "<template />\n");
      git(["add", "src/App.vue"]);
      git(["commit", "-m", "change"]);

      const result = spawnSync(
        "bun",
        [join(repoRoot, "scripts", "change-scope.ts"), "--ci", "--base", baseSha, "--json"],
        {
          cwd: dir,
          encoding: "utf8",
          env: { ...process.env, GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" },
        },
      );
      expect(result.status, `选择器退出码异常：${result.stderr ?? ""}`).toBe(0);
      const selection = JSON.parse(result.stdout ?? "{}") as {
        buckets: string[];
        full: boolean;
      };
      expect(selection.full).toBe(false);
      expect(selection.buckets).toEqual(["frontend"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
