import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";
import { planBackendTestScope } from "./backend-test-scope.ts";
import {
  envForTarget,
  extBuildArgsForTarget,
  isHeavyTarget,
  orderForScheduling,
  packageNameFromId,
  selectExtTargetsForScope,
  selectTargetsForScope,
  threadWeightForTarget,
  type DiscoveredExtTarget,
  type DiscoveredTarget,
} from "./test-exec.ts";

const script = gateScript("test-exec.ts");
const run = (args: string[]) => runGateScript(script, args);

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

interface FixtureOverrides {
  rootManifest?: string;
  alphaManifest?: string;
  testSh?: string;
  files?: Record<string, string>;
  withoutLib?: boolean;
}

const DEFAULT_TEST_SH = [
  "#!/bin/sh",
  "set -eu",
  "# 入口自检先行（真实 scripts/test.sh 同址接线）",
  "bun scripts/test-exec.ts check",
  "bun scripts/test-exec.ts",
  "( cd backend && cargo test --workspace --doc )",
  "",
].join("\n");

function makeFixture(overrides: FixtureOverrides = {}): string {
  const root = mkdtempSync(join(tmpdir(), "test-exec-"));
  tempDirs.push(root);
  const backendDir = join(root, "backend");
  const alpha = join(backendDir, "crates", "alpha");
  mkdirSync(join(alpha, "src"), { recursive: true });
  mkdirSync(join(alpha, "tests"), { recursive: true });
  mkdirSync(join(backendDir, "src"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });

  writeFileSync(
    join(backendDir, "Cargo.toml"),
    overrides.rootManifest ??
      [
        "[package]",
        'name = "root-app"',
        'version = "0.0.0"',
        'edition = "2021"',
        "",
        "[workspace]",
        'members = ["crates/*"]',
        "",
      ].join("\n"),
  );
  if (overrides.withoutLib !== true) {
    writeFileSync(join(backendDir, "src", "lib.rs"), "pub fn boot() {}\n");
    writeFileSync(join(alpha, "src", "lib.rs"), "pub fn alpha() {}\n");
  }
  writeFileSync(
    join(alpha, "Cargo.toml"),
    overrides.alphaManifest ??
      [
        "[package]",
        'name = "alpha"',
        'version = "0.0.0"',
        'edition = "2021"',
        "",
        "[[test]]",
        'name = "e2e"',
        'path = "tests/e2e.rs"',
        "harness = false",
        "",
      ].join("\n"),
  );
  writeFileSync(join(alpha, "tests", "e2e.rs"), "fn main() {}\n");
  writeFileSync(join(alpha, "tests", "api.rs"), "#[test]\nfn api() {}\n");
  writeFileSync(join(root, "scripts", "test.sh"), overrides.testSh ?? DEFAULT_TEST_SH);
  for (const [rel, content] of Object.entries(overrides.files ?? {})) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

const ROOT_WITH_TEST_FALSE_BIN = [
  "[package]",
  'name = "root-app"',
  'version = "0.0.0"',
  'edition = "2021"',
  "",
  "[workspace]",
  'members = ["crates/*"]',
  "",
  "[[bin]]",
  'name = "root-app"',
  'path = "src/main.rs"',
  "test = false",
  "",
].join("\n");

const ROOT_NAMED_TAURI_APP = [
  "[package]",
  'name = "tauri-app"',
  'version = "0.0.0"',
  'edition = "2021"',
  "",
  "[workspace]",
  'members = ["crates/*"]',
  "",
].join("\n");

describe("测试执行器两入口覆盖守门（issue #1112）", () => {
  it("合规夹具：目标清单与两入口并集全等 → 通过", () => {
    const r = run(["check", "--root", makeFixture()]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("目标 6 个");
    expect(r.output).toContain("并发入口 4");
    expect(r.output).toContain("集成测试 2");
    expect(r.output).toContain("e2e");
  });

  it("plan --package 只列指定包目标（发现面不变、过滤只作用于展示/执行）", () => {
    const r = run(["plan", "--root", makeFixture(), "--package", "alpha"]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("alpha::");
    expect(r.output).not.toContain("root-app::");
  });

  it("同包内 lib 与集成 target 同名不撞键（执行面核对键含 kind）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        files: { "backend/crates/alpha/tests/alpha.rs": "#[test]\nfn same_name() {}\n" },
      }),
    ]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("目标 7 个");
    expect(r.output).toContain("lib 单测 2");
    expect(r.output).toContain("集成测试 3");
  });

  it("新增 harness=false 测试目标自动进入并发面（无需第二入口登记、不得静默漏跑）", () => {
    const root = makeFixture({
      alphaManifest: [
        "[package]",
        'name = "alpha"',
        'version = "0.0.0"',
        'edition = "2021"',
        "",
        "[[test]]",
        'name = "e2e"',
        'path = "tests/e2e.rs"',
        "harness = false",
        "",
        "[[test]]",
        'name = "custom"',
        'path = "tests/custom.rs"',
        "harness = false",
        "",
      ].join("\n"),
      files: { "backend/crates/alpha/tests/custom.rs": "fn main() {}\n" },
    });
    const r = run(["check", "--root", root]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("目标 7 个");
    expect(r.output).toContain("并发入口 5");
    expect(r.output).toContain("harness=false 重型目标 2 个");
    const plan = run(["plan", "--root", root]);
    expect(plan.status).toBe(0);
    expect(plan.output).toContain("alpha::custom");
    expect(plan.output).toContain("重型道");
  });

  it("scripts/test.sh 直跑 cargo --test e2e（与并发入口重复登记）→ 红", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: [
          "#!/bin/sh",
          "set -eu",
          "bun scripts/test-exec.ts",
          "( cd backend && cargo test --workspace --test e2e )",
          "( cd backend && cargo test --workspace --doc )",
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("alpha::e2e");
    expect(r.output).toContain("--test e2e");
    expect(r.output).toContain("重复");
  });

  it("scripts/test.sh 直跑并发面集成目标（--test api 漂移）→ 红", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: [
          "#!/bin/sh",
          "set -eu",
          "bun scripts/test-exec.ts",
          "( cd backend && cargo test --workspace --test api )",
          "( cd backend && cargo test --workspace --doc )",
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("--test api");
    expect(r.output).toContain("alpha::api");
    expect(r.output).toContain("重复");
  });

  it("缺 cargo test --doc → 红（doc-test 静默漏跑即红）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: ["#!/bin/sh", "set -eu", "bun scripts/test-exec.ts", ""].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("doc-test");
  });

  it("doc 入口退化成 `cargo test --doc`（缺 workspace 范围）→ 红", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: [
          "#!/bin/sh",
          "set -eu",
          "bun scripts/test-exec.ts",
          "( cd backend && cargo test --doc )",
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("缺 workspace 范围");
    expect(r.output).toContain("doc-test 静默漏跑");
  });

  it("执行器等价性：测试运行期读 cargo 注入环境变量 → 红（fail loud）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        files: {
          "backend/src/reads_manifest.rs":
            'pub fn root() -> String { std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default() }\n',
        },
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("执行器等价性");
    expect(r.output).toContain("CARGO_MANIFEST_DIR");
  });

  it("执行器等价性：注释里提到变量名不算命中（注释掩码，不假红）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        files: {
          "backend/src/notes.rs":
            '// 约定：测试运行期不得写 std::env::var("CARGO_MANIFEST_DIR")\n' +
            '/// 同上：env::var("OUT_DIR")\n' +
            "pub fn ok() {}\n",
        },
      }),
    ]);
    expect(r.status).toBe(0);
  });

  it("工作区无 doc-test 目标却在非并发入口登记 --doc → 红（登记失效）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        withoutLib: true,
        alphaManifest: [
          "[package]",
          'name = "alpha"',
          'version = "0.0.0"',
          'edition = "2021"',
          "",
          "[[test]]",
          'name = "e2e"',
          'path = "tests/e2e.rs"',
          "harness = false",
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("无 doc-test 目标");
  });

  it("scripts/test.sh 删掉并发入口调用 → 红（接线删除即红）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: ["#!/bin/sh", "set -eu", "( cd backend && cargo test --workspace --doc )", ""].join(
          "\n",
        ),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未调用并发入口");
  });

  it("scripts/test.sh 三条入口全被 echo 包成说明文字 → 红（说明文字不算命令位置）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: [
          "#!/bin/sh",
          "set -eu",
          "bun scripts/test-exec.ts check",
          'echo "bun scripts/test-exec.ts"',
          'echo "( cd backend && cargo test --workspace --doc )"',
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("静默漏跑");
    expect(r.output).toContain("未调用并发入口");
  });

  it("scripts/test.sh 只留自检行 `… check`、运行行被 echo → 红（自检行不算运行接线）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: [
          "#!/bin/sh",
          "set -eu",
          "bun scripts/test-exec.ts check",
          'echo "bun scripts/test-exec.ts"',
          "( cd backend && cargo test --workspace --doc )",
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未调用并发入口");
  });

  it("scripts/test.sh 合法前缀写法（command / if / VAR=x）仍算运行接线 → 不假红", () => {
    for (const parallelLine of [
      "command bun scripts/test-exec.ts",
      "if bun scripts/test-exec.ts; then :; fi",
      "LEDGER_JOBS=4 bun scripts/test-exec.ts",
    ]) {
      const r = run([
        "check",
        "--root",
        makeFixture({
          testSh: [
            "#!/bin/sh",
            "set -eu",
            parallelLine,
            "( cd backend && cargo test --workspace --doc )",
            "",
          ].join("\n"),
        }),
      ]);
      expect(r.status, parallelLine).toBe(0);
    }
  });

  it("doc 入口用 `--all` 别名（`cargo test --all --doc`）→ 不假红", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        testSh: [
          "#!/bin/sh",
          "set -eu",
          "bun scripts/test-exec.ts",
          "( cd backend && cargo test --all --doc )",
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(0);
  });

  it("manifest 出现 auto* 开关（发现面被改写）→ 红（拒绝猜测）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        alphaManifest: [
          "[package]",
          'name = "alpha"',
          'version = "0.0.0"',
          'edition = "2021"',
          "autotests = false",
          "",
          "[[test]]",
          'name = "e2e"',
          'path = "tests/e2e.rs"',
          "harness = false",
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("autotests");
  });

  it("members 出现未支持的 glob 形态 → 红", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        rootManifest: [
          "[package]",
          'name = "root-app"',
          'version = "0.0.0"',
          'edition = "2021"',
          "",
          "[workspace]",
          'members = ["crates/**"]',
          "",
        ].join("\n"),
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未支持的 members glob");
  });

  it("bin test = false 且源码零单测 → 绿（bin 不入目标清单）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        rootManifest: ROOT_WITH_TEST_FALSE_BIN,
        files: { "backend/src/main.rs": "fn main() {}\n" },
      }),
    ]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("目标 6 个");
    expect(r.output).toContain("bin 单测 0");
  });

  it("bin test = false 但源码新增 #[test] → 红（静默漏跑即红）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        rootManifest: ROOT_WITH_TEST_FALSE_BIN,
        files: {
          "backend/src/main.rs": "#[test]\nfn stray() {}\n\nfn main() {}\n",
        },
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("test = false");
    expect(r.output).toContain("静默漏跑");
  });

  it("bin test = false 源码注释里提到 #[test] → 不假红（注释掩码）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        rootManifest: ROOT_WITH_TEST_FALSE_BIN,
        files: {
          "backend/src/main.rs": "// 不要在 bin 里加 #[test] 或 #[cfg(test)]\nfn main() {}\n",
        },
      }),
    ]);
    expect(r.status).toBe(0);
  });

  it("bin 带单测且未登记豁免 → 红（bin 单测不入并发入口）", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        files: { "backend/src/main.rs": "#[test]\nfn unit() {}\n\nfn main() {}\n" },
      }),
    ]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("bin 单测未登记豁免");
    expect(r.output).toContain("root-app::root-app");
  });

  it("豁免登记命中（ledger-perf::ledger-perf）→ 出并发入口，summary 标注承接入口", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        rootManifest: '[workspace]\nmembers = ["crates/*"]\n',
        files: {
          "backend/crates/ledger-perf/Cargo.toml":
            '[package]\nname = "ledger-perf"\nversion = "0.1.0"\n',
          "backend/crates/ledger-perf/src/main.rs": "#[test]\nfn gen() {}\n\nfn main() {}\n",
        },
      }),
    ]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("bin 单测豁免 1 个");
    expect(r.output).toContain("ledger-perf → perf-bench.yml 每日基准");
    expect(r.output).toContain("bin 单测 0");
  });

  it("显式 [[bin]] 带 required-features 时豁免登记同步识别并标注 --features perf-bench", () => {
    const r = run([
      "check",
      "--root",
      makeFixture({
        rootManifest: '[workspace]\nmembers = ["crates/*"]\n',
        files: {
          "backend/crates/ledger-perf/Cargo.toml": [
            "[package]",
            'name = "ledger-perf"',
            'version = "0.1.0"',
            "",
            "[features]",
            "perf-bench = []",
            "",
            "[[bin]]",
            'name = "ledger-perf"',
            'path = "src/main.rs"',
            'required-features = ["perf-bench"]',
            "",
          ].join("\n"),
          "backend/crates/ledger-perf/src/main.rs": "#[test]\nfn gen() {}\n\nfn main() {}\n",
        },
      }),
    ]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("bin 单测豁免 1 个");
    expect(r.output).toContain("ledger-perf → perf-bench.yml 每日基准");
    expect(r.output).toContain("--features perf-bench");
  });

  it("bin 删除后残留的死登记 → 不红（无副作用，summary 不再展示）", () => {
    const r = run(["check", "--root", makeFixture({ rootManifest: ROOT_NAMED_TAURI_APP })]);
    expect(r.status).toBe(0);
    expect(r.output).not.toContain("bin 单测豁免");
  });
});

describe("调度增强与 backend-test-scope 接入（issue #2670）", () => {
  const fakeTarget = (
    pkg: string,
    target: string,
    kind: DiscoveredTarget["kind"],
    harnessFalse = false,
  ): DiscoveredTarget => ({ package: pkg, target, kind, harnessFalse, cwd: "backend" });
  const keyOf = (t: DiscoveredTarget): string => `${t.package}::${t.target}::${t.kind}`;

  it("重型目标优先派发：e2e 与 ledger-sync-engine lib 在轻量目标之前", () => {
    const targets = [
      fakeTarget("ledger-b", "b_lib", "lib"),
      fakeTarget("ledger-a", "a_lib", "lib"),
      fakeTarget("ledger-integration-tests", "e2e", "test", true),
      fakeTarget("ledger-sync-engine", "ledger_sync_engine", "lib"),
    ];
    expect(targets.filter(isHeavyTarget).map(keyOf)).toEqual([
      "ledger-integration-tests::e2e::test",
      "ledger-sync-engine::ledger_sync_engine::lib",
    ]);
    expect(orderForScheduling(targets).map(keyOf)).toEqual([
      "ledger-integration-tests::e2e::test",
      "ledger-sync-engine::ledger_sync_engine::lib",
      "ledger-a::a_lib::lib",
      "ledger-b::b_lib::lib",
    ]);
  });

  it("线程权重按预算分配：重型取半数预算、轻量取 1，核数不足时不超订", () => {
    const e2e = fakeTarget("ledger-integration-tests", "e2e", "test", true);
    const syncLib = fakeTarget("ledger-sync-engine", "ledger_sync_engine", "lib");
    const light = fakeTarget("ledger-loan", "ledger_loan", "lib");
    expect(threadWeightForTarget(e2e, 4)).toBe(2);
    expect(threadWeightForTarget(syncLib, 4)).toBe(2);
    expect(threadWeightForTarget(light, 4)).toBe(1);
    expect(threadWeightForTarget(e2e, 2)).toBe(1);
    expect(threadWeightForTarget(syncLib, 16)).toBe(8);
    expect(threadWeightForTarget(syncLib, 1)).toBe(1);
  });

  it("scoped 计划只选该域 crate 与直接依赖者 lib、登记集成 target 与 e2e", () => {
    const plan = planBackendTestScope(["backend/crates/loan/src/lib.rs"], {
      packages: [
        { name: "ledger-loan", manifestDir: "backend/crates/loan", dependencies: [] },
        {
          name: "ledger-sync-engine",
          manifestDir: "backend/crates/sync-engine",
          dependencies: ["ledger-loan"],
        },
        {
          name: "ledger-integration-tests",
          manifestDir: "backend/crates/integration-tests",
          dependencies: ["ledger-loan"],
        },
      ],
    });
    expect(plan.mode).toBe("scoped");
    expect(plan.e2eFeaturesEnvValue).toBe("loans");
    const targets = [
      fakeTarget("ledger-loan", "ledger_loan", "lib"),
      fakeTarget("ledger-sync-engine", "ledger_sync_engine", "lib"),
      fakeTarget("ledger-infra", "ledger_infra", "lib"),
      fakeTarget("ledger-integration-tests", "api_server", "test"),
      fakeTarget("ledger-integration-tests", "e2e", "test", true),
    ];
    expect(selectTargetsForScope(targets, plan, null).map(keyOf).sort()).toEqual([
      "ledger-integration-tests::e2e::test",
      "ledger-loan::ledger_loan::lib",
      "ledger-sync-engine::ledger_sync_engine::lib",
    ]);
  });

  it("full 计划选全部目标（main push/schedule/--full 口径）", () => {
    const plan = planBackendTestScope([], { forceFull: true });
    expect(plan.mode).toBe("full");
    const targets = [
      fakeTarget("ledger-infra", "ledger_infra", "lib"),
      fakeTarget("ledger-integration-tests", "e2e", "test", true),
    ];
    expect(selectTargetsForScope(targets, plan, null)).toEqual(targets);
    expect(selectTargetsForScope(targets, null, null)).toEqual(targets);
  });

  it("LEDGER_E2E_FEATURES 只透传给 e2e：scoped 写入、full 清除、legacy 透传宿主值", () => {
    const e2e = fakeTarget("ledger-integration-tests", "e2e", "test", true);
    const apiServer = fakeTarget("ledger-integration-tests", "api_server", "test");
    const base = { LEDGER_E2E_FEATURES: "stale" };
    expect(envForTarget(base, e2e, 2, "loans").LEDGER_E2E_FEATURES).toBe("loans");
    expect(envForTarget(base, e2e, 2, "").LEDGER_E2E_FEATURES).toBeUndefined();
    expect(envForTarget(base, e2e, 2, null).LEDGER_E2E_FEATURES).toBe("stale");
    expect(envForTarget({}, apiServer, 2, "loans").LEDGER_E2E_FEATURES).toBeUndefined();
    expect(envForTarget({}, apiServer, 2, "loans").RUST_TEST_THREADS).toBe("2");
    expect(envForTarget({}, e2e, 2, "loans").RUST_TEST_THREADS).toBeUndefined();
  });

  it("plan 干跑标注 e2e 目标 env：宿主 LEDGER_E2E_FEATURES 透传（删 envForTarget 调用即红，#2670 G7）", () => {
    const previous = process.env.LEDGER_E2E_FEATURES;
    process.env.LEDGER_E2E_FEATURES = "loans";
    try {
      const r = run(["plan", "--package", "ledger-integration-tests"]);
      expect(r.status, r.output).toBe(0);
      const e2eLine = r.output
        .split("\n")
        .find((line) => line.includes("ledger-integration-tests::e2e"));
      expect(e2eLine).toContain("LEDGER_E2E_FEATURES=loans");
    } finally {
      if (previous === undefined) delete process.env.LEDGER_E2E_FEATURES;
      else process.env.LEDGER_E2E_FEATURES = previous;
    }
  });

  it("run 执行面经 envForTarget 注入 e2e env（删调用点即红，#2670 G7）", () => {
    const src = readFileSync(join(process.cwd(), "scripts/test-exec.ts"), "utf8");
    const callAt = src.indexOf("env: envForTarget(");
    expect(callAt).toBeGreaterThanOrEqual(0);
    const argAt = src.indexOf("scopePlan?.e2eFeaturesEnvValue ?? null", callAt);
    expect(argAt).toBeGreaterThan(callAt);
    expect(argAt - callAt).toBeLessThan(300);
  });

  it("真实仓库 plan --scoped 单域：只列该域与直接依赖者目标", () => {
    const r = run(["plan", "--scoped", "--paths", "backend/crates/loan/src/lib.rs"]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("ledger-loan::");
    expect(r.output).toContain("ledger-integration-tests::e2e");
    expect(r.output).not.toContain("ledger-infra::");
    expect(r.output).not.toContain("ledger-native::");
  });
});

describe("外部 crate ext/ledger-native 选跑与接线守门（issue #2849）", () => {
  it("真实仓库 plan --scoped 命中 ext/ledger-native：仅列独立 manifest 目标，不拉起后端 crate", () => {
    const r = run(["plan", "--scoped", "--paths", "ext/ledger-native/src/agent/mod.rs"]);
    expect(r.status, r.output).toBe(0);
    expect(r.output).toContain("extCrates=[ledger-native]");
    expect(r.output).toContain(
      "lib   ledger-native::ledger_native  --manifest-path ext/ledger-native/Cargo.toml",
    );
    expect(r.output).not.toContain("ledger-loan::");
    expect(r.output).not.toContain("ledger-infra::");
  });

  it("真实仓库 plan --package ledger-native 与 --all 均识别独立 manifest，--skip-ext 可排除", () => {
    const pkgPlan = run(["plan", "--package", "ledger-native"]);
    expect(pkgPlan.status, pkgPlan.output).toBe(0);
    expect(pkgPlan.output).toContain(
      "lib   ledger-native::ledger_native  --manifest-path ext/ledger-native/Cargo.toml",
    );
    expect(pkgPlan.output).not.toContain("ledger-loan::");

    const allPlan = run(["plan", "--all"]);
    expect(allPlan.status, allPlan.output).toBe(0);
    expect(allPlan.output).toContain("--manifest-path ext/ledger-native/Cargo.toml");

    const skipScoped = run([
      "plan",
      "--scoped",
      "--skip-ext",
      "--paths",
      "ext/ledger-native/src/lib.rs",
    ]);
    expect(skipScoped.status, skipScoped.output).toBe(0);
    expect(skipScoped.output).not.toContain("ledger-native::");
  });

  it("extBuildArgsForTarget 仅在存在对应目标时传 --lib / --test *，且始终带 --manifest-path 与 --workspace", () => {
    const libOnly: DiscoveredExtTarget = {
      package: "ledger-native",
      dir: "ext/ledger-native",
      manifestPath: "ext/ledger-native/Cargo.toml",
      cwd: "/tmp/ext/ledger-native",
      targets: [
        {
          package: "ledger-native",
          target: "ledger_native",
          kind: "lib",
          harnessFalse: false,
          cwd: "/tmp/ext/ledger-native",
        },
      ],
    };
    expect(extBuildArgsForTarget(libOnly)).toEqual([
      "test",
      "--manifest-path",
      "ext/ledger-native/Cargo.toml",
      "--workspace",
      "--lib",
      "--no-run",
      "--message-format=json-render-diagnostics",
    ]);
    const withIntegration: DiscoveredExtTarget = {
      ...libOnly,
      targets: [
        ...libOnly.targets,
        {
          package: "ledger-native",
          target: "smoke",
          kind: "test",
          harnessFalse: false,
          cwd: "/tmp/ext/ledger-native",
        },
      ],
    };
    expect(extBuildArgsForTarget(withIntegration)).toContain("--test");
    expect(extBuildArgsForTarget(withIntegration)).toContain("*");
  });

  it("selectExtTargetsForScope 按 scoped extCrates 与 --package 精确过滤，缺失登记即不选中", () => {
    const extTarget: DiscoveredExtTarget = {
      package: "ledger-native",
      dir: "ext/ledger-native",
      manifestPath: "ext/ledger-native/Cargo.toml",
      cwd: "/tmp/ext/ledger-native",
      targets: [],
    };
    const extPlan = planBackendTestScope(["ext/ledger-native/src/lib.rs"]);
    expect(selectExtTargetsForScope([extTarget], extPlan, null)).toEqual([extTarget]);
    const backendOnlyPlan = planBackendTestScope(["backend/crates/loan/src/lib.rs"]);
    expect(selectExtTargetsForScope([extTarget], backendOnlyPlan, null)).toEqual([]);
    expect(selectExtTargetsForScope([extTarget], null, new Set(["ledger-native"]))).toEqual([
      extTarget,
    ]);
    expect(selectExtTargetsForScope([extTarget], null, new Set(["ledger-loan"]))).toEqual([]);
  });

  it("夹具 ext/ledger-native 清单缺失或包名漂移时 check 变红（删登记清单即红）", () => {
    const missingManifest = run([
      "check",
      "--root",
      makeFixture({
        files: { "ext/ledger-native/src/lib.rs": "pub fn x() {}\n" },
      }),
    ]);
    expect(missingManifest.status).toBe(1);
    expect(missingManifest.output).toContain("ledger-native");
    expect(missingManifest.output).toContain("ext/ledger-native/Cargo.toml");

    const renamedPkg = run([
      "check",
      "--root",
      makeFixture({
        files: {
          "ext/ledger-native/Cargo.toml": '[package]\nname = "wrong-name"\nversion = "0.1.0"\n',
          "ext/ledger-native/src/lib.rs": "pub fn x() {}\n",
        },
      }),
    ]);
    expect(renamedPkg.status).toBe(1);
    expect(renamedPkg.output).toContain("不一致");
    expect(renamedPkg.output).toContain("wrong-name");
  });

  it("packageNameFromId 同时兼容 cargo 显式包名与同目录名省略写法", () => {
    expect(packageNameFromId("path+file:///repo/backend/crates/loan#ledger-loan@0.12.0")).toBe(
      "ledger-loan",
    );
    expect(packageNameFromId("path+file:///repo/ext/ledger-native#0.1.0")).toBe("ledger-native");
  });

  it("run 执行面真实接线 discoverExtTargets / selectExtTargetsForScope / buildExtTestBinaries", () => {
    const src = readFileSync(join(process.cwd(), "scripts/test-exec.ts"), "utf8");
    expect(src).toContain("selectExtTargetsForScope(extDiscovery.extTargets");
    expect(src).toContain("buildExtTestBinaries(cargo, rootDir, extTarget)");
    expect(src).toContain('"--manifest-path", extTarget.manifestPath, "--workspace"');
  });
});

describe("覆盖守门真实仓库绿基线（删除即变红，观察面 = 守门退出码与输出）", () => {
  it("真实仓库：两条入口 + 等价性守门齐备 → 通过", () => {
    const r = run(["check"]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("测试执行覆盖守门");
  });
});
