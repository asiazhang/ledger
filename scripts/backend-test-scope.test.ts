import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadCargoPackages } from "./affected-packages.ts";
import {
  BACKEND_TEST_SCOPE_E2E_ENV_VAR,
  EXT_CRATE_TEST_SCOPES,
  MULTI_DOMAIN_THRESHOLD,
  discoverE2eFeatureStems,
  discoverIntegrationTestTargets,
  discoverWorkspaceCrates,
  planBackendTestScope,
  registeredCrateNames,
  registeredE2eFeatureStems,
  registeredExtCrateNames,
  registeredIntegrationTestTargets,
} from "./backend-test-scope.ts";
import { EXT_CRATES } from "./check-structure.ts";

const repoRoot = process.cwd();

describe("backend-test-scope 完整性守门（issue #2668）", () => {
  it("工作区全部 crate 必须显式登记或标 full-only，登记项不得漂移失效", () => {
    const discovered = discoverWorkspaceCrates(repoRoot)
      .map((crate) => crate.name)
      .sort();
    const registered = registeredCrateNames().sort();
    expect(registered).toEqual(discovered);
    expect(registered).toContain("ledger-loan");
    expect(registered).toContain("ledger-integration-tests");
    expect(registered).toContain("ledger-perf");
  });

  it("backend/tests 全部集成 target 必须显式登记或标 full-only", () => {
    const discovered = discoverIntegrationTestTargets(repoRoot).sort();
    expect(registeredIntegrationTestTargets().sort()).toEqual(discovered);
    expect(discovered).toContain("e2e");
    expect(discovered).toContain("api_server");
  });

  it("EXT_CRATE_TEST_SCOPES 与 check-structure EXT_CRATES 一致且不入后端 CRATES（#2849）", () => {
    const expected = EXT_CRATES.map((entry) => ({ crate: entry.name, dir: entry.dir })).sort(
      (a, b) => a.crate.localeCompare(b.crate),
    );
    const actual = [...EXT_CRATE_TEST_SCOPES].sort((a, b) => a.crate.localeCompare(b.crate));
    expect(actual).toEqual(expected);
    expect(registeredExtCrateNames()).toEqual(["ledger-native"]);
    expect(registeredCrateNames()).not.toContain("ledger-native");
  });

  it("tests/e2e/features 全部 .feature 必须显式登记或标 full-only", () => {
    const discovered = discoverE2eFeatureStems(repoRoot).sort();
    expect(registeredE2eFeatureStems().sort()).toEqual(discovered);
    expect(discovered).toContain("loans");
    expect(discovered.length).toBeGreaterThan(40);
  });
});

describe("backend-test-scope 选跑计划（issue #2668）", () => {
  it("单域 loan 改动精确命中 ledger-loan 与 loans.feature 及 e2e target", () => {
    const plan = planBackendTestScope(["backend/crates/loan/src/lib.rs"]);
    expect(plan.mode).toBe("scoped");
    expect(plan.fullReason).toBeNull();
    expect(plan.fullReasonCode).toBeNull();
    expect(plan.domains).toEqual(["loan"]);
    expect(plan.crates).toEqual(["ledger-loan"]);
    expect(plan.features).toEqual(["loans"]);
    expect(plan.integrationTargets).toContain("e2e");
    expect(plan.e2eFeaturesEnvValue).toBe("loans");
    expect(BACKEND_TEST_SCOPE_E2E_ENV_VAR).toBe("LEDGER_E2E_FEATURES");
  });

  it("给出 cargo 包图时直接业务依赖者单列且不含壳包 tauri-app", () => {
    const packages = loadCargoPackages(repoRoot);
    expect(packages).not.toBeNull();
    const plan = planBackendTestScope(["backend/crates/loan/src/lib.rs"], { packages });
    expect(plan.crates).toEqual(["ledger-loan"]);
    expect(plan.dependentCrates).toContain("ledger-sync-engine");
    expect(plan.dependentCrates).not.toContain("tauri-app");
    expect(plan.dependentCrates).not.toContain("ledger-loan");
  });

  it("共享底座路径一律回退全量并给出 shared-base 原因", () => {
    const sharedPaths = [
      "backend/crates/infra/src/lib.rs",
      "backend/crates/sync-protocol/src/lib.rs",
      "backend/migrations/0001_init.sql",
      "backend/src/main.rs",
      "backend/Cargo.toml",
      "backend/Cargo.lock",
      "backend/crates/loan/Cargo.toml",
    ];
    for (const path of sharedPaths) {
      const plan = planBackendTestScope([path]);
      expect(plan.mode).toBe("full");
      expect(plan.fullReasonCode).toBe("shared-base");
      expect(plan.fullReason).toContain(path);
      expect(plan.e2eFeaturesEnvValue).toBe("");
    }
  });

  it("未登记 crate 与未登记 feature 路径回退全量并给出 unregistered-path 原因", () => {
    for (const path of [
      "backend/crates/not-yet-registered/src/lib.rs",
      "backend/tests/e2e/features/not_yet_registered.feature",
    ]) {
      const plan = planBackendTestScope([path]);
      expect(plan.mode).toBe("full");
      expect(plan.fullReasonCode).toBe("unregistered-path");
      expect(plan.fullReason).toContain(path);
    }
  });

  it("已登记 full-only crate 路径回退全量并给出 full-only-path 原因（#2668 G6）", () => {
    for (const path of [
      "backend/crates/integration-tests/tests/blocking_client_guard.rs",
      "backend/crates/test-support/src/lib.rs",
      "backend/crates/integration-test-support/src/lib.rs",
    ]) {
      const plan = planBackendTestScope([path]);
      expect(plan.mode).toBe("full");
      expect(plan.fullReasonCode).toBe("full-only-path");
      expect(plan.fullReason).toContain(path);
    }
  });

  it("CLI 对 full-only crate 路径输出 full-only-path 原因码（#2668 G6）", () => {
    for (const path of [
      "backend/crates/integration-tests/tests/blocking_client_guard.rs",
      "backend/crates/test-support/src/lib.rs",
      "backend/crates/integration-test-support/src/lib.rs",
    ]) {
      const result = spawnSync(
        "bun",
        [join(repoRoot, "scripts", "backend-test-scope.ts"), "--paths", path],
        { cwd: repoRoot, encoding: "utf8" },
      );
      expect(result.status, result.stderr ?? "").toBe(0);
      const plan = JSON.parse(result.stdout ?? "{}") as { mode: string; fullReasonCode: string };
      expect(plan.mode).toBe("full");
      expect(plan.fullReasonCode).toBe("full-only-path");
    }
  });

  it("e2e.rs 的 .feature 过滤真实消费 LEDGER_E2E_FEATURES 并按 file_stem 比对（#2668 G7 接线）", () => {
    const src = readFileSync(join(repoRoot, "backend/tests/e2e.rs"), "utf8");
    expect(src).toContain(`std::env::var("${BACKEND_TEST_SCOPE_E2E_ENV_VAR}")`);
    expect(src).toContain("fn feature_stem_matches(");
    expect(src).toContain("path.file_stem()");
    expect(src).toContain("stems.iter().any(|wanted| wanted.as_str() == stem)");
    expect(src).toContain("let feature_filter = ledger_e2e_feature_filter();");
    expect(src).toContain("feature_stem_matches(feature.path.as_deref(), &feature_filter)");
    expect(src).toContain("LedgerWorld::filter_run(");
  });

  it("多域改动超过阈值常量回退全量，阈值内仍按域并集选跑", () => {
    expect(MULTI_DOMAIN_THRESHOLD).toBe(3);
    const within = planBackendTestScope([
      "backend/crates/loan/src/lib.rs",
      "backend/crates/budget/src/lib.rs",
      "backend/crates/merchants/src/lib.rs",
    ]);
    expect(within.mode).toBe("scoped");
    expect(within.crates).toEqual(["ledger-budget", "ledger-loan", "ledger-merchants"]);
    expect(within.features).toEqual(["budget", "loans", "merchants"]);
    const exceeded = planBackendTestScope([
      "backend/crates/loan/src/lib.rs",
      "backend/crates/budget/src/lib.rs",
      "backend/crates/merchants/src/lib.rs",
      "backend/crates/pension/src/lib.rs",
    ]);
    expect(exceeded.mode).toBe("full");
    expect(exceeded.fullReasonCode).toBe("multi-domain-threshold");
    expect(exceeded.fullReason).toContain("4");
  });

  it("强制全量与 main push/schedule 事件一律全量，pull_request 不强制", () => {
    const path = ["backend/crates/loan/src/lib.rs"];
    expect(planBackendTestScope(path, { forceFull: true }).fullReasonCode).toBe("forced-full");
    expect(planBackendTestScope(path, { event: "main-push" }).mode).toBe("full");
    expect(planBackendTestScope(path, { event: "main-push" }).fullReasonCode).toBe("forced-full");
    expect(planBackendTestScope(path, { event: "schedule" }).mode).toBe("full");
    expect(planBackendTestScope(path, { event: "schedule" }).fullReasonCode).toBe("forced-full");
    expect(planBackendTestScope(path, { event: "pull-request" }).mode).toBe("scoped");
    expect(planBackendTestScope(path, { event: "local" }).mode).toBe("scoped");
  });

  it("ext/ledger-native 改动精确命中外部 crate，不误触发后端全量（#2849）", () => {
    for (const path of [
      "ext/ledger-native/src/lib.rs",
      "ext/ledger-native/src/agent/mod.rs",
      "ext/ledger-native/Cargo.toml",
    ]) {
      const plan = planBackendTestScope([path]);
      expect(plan.mode).toBe("scoped");
      expect(plan.fullReasonCode).toBeNull();
      expect(plan.domains).toEqual([]);
      expect(plan.crates).toEqual([]);
      expect(plan.dependentCrates).toEqual([]);
      expect(plan.integrationTargets).toEqual([]);
      expect(plan.extCrates).toEqual(["ledger-native"]);
    }
    const mixed = planBackendTestScope([
      "ext/ledger-native/src/lib.rs",
      "backend/crates/loan/src/lib.rs",
    ]);
    expect(mixed.mode).toBe("scoped");
    expect(mixed.domains).toEqual(["loan"]);
    expect(mixed.crates).toEqual(["ledger-loan"]);
    expect(mixed.extCrates).toEqual(["ledger-native"]);
    expect(planBackendTestScope([], { forceFull: true }).extCrates).toEqual(["ledger-native"]);
  });

  it("无改动给出空的 scoped 计划，非后端路径不拉起后端目标", () => {
    const empty = planBackendTestScope([]);
    expect(empty.mode).toBe("scoped");
    expect(empty.crates).toEqual([]);
    expect(empty.features).toEqual([]);
    expect(empty.integrationTargets).toEqual([]);
    expect(empty.e2eFeaturesEnvValue).toBe("");
    const frontendOnly = planBackendTestScope(["src/components/Foo.vue"]);
    expect(frontendOnly.mode).toBe("scoped");
    expect(frontendOnly.crates).toEqual([]);
  });

  it("feature 文件自身改动按 stem 反查所属域选跑", () => {
    const plan = planBackendTestScope(["backend/tests/e2e/features/loans.feature"]);
    expect(plan.mode).toBe("scoped");
    expect(plan.crates).toEqual(["ledger-loan"]);
    expect(plan.features).toEqual(["loans"]);
  });

  it("CLI 输出 JSON 计划与模块计算一致", () => {
    const result = spawnSync(
      "bun",
      [
        join(repoRoot, "scripts", "backend-test-scope.ts"),
        "--paths",
        "backend/crates/loan/src/lib.rs",
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    expect(result.status, result.stderr ?? "").toBe(0);
    const plan = JSON.parse(result.stdout ?? "{}") as {
      mode: string;
      crates: string[];
      features: string[];
      e2eFeaturesEnvValue: string;
    };
    expect(plan.mode).toBe("scoped");
    expect(plan.crates).toEqual(["ledger-loan"]);
    expect(plan.features).toEqual(["loans"]);
    expect(plan.e2eFeaturesEnvValue).toBe("loans");
  });

  it("CLI --full 与 --event main-push 输出全量计划", () => {
    for (const args of [["--full"], ["--all"], ["--event", "schedule"]]) {
      const result = spawnSync(
        "bun",
        [
          join(repoRoot, "scripts", "backend-test-scope.ts"),
          ...args,
          "--paths",
          "backend/crates/loan/src/lib.rs",
        ],
        { cwd: repoRoot, encoding: "utf8" },
      );
      expect(result.status, result.stderr ?? "").toBe(0);
      const plan = JSON.parse(result.stdout ?? "{}") as { mode: string; fullReasonCode: string };
      expect(plan.mode).toBe("full");
      expect(plan.fullReasonCode).toBe("forced-full");
    }
  });
});
