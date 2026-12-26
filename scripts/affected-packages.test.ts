import { describe, expect, it } from "bun:test";
import {
  affectedPackages,
  clippyArgvForPaths,
  hasShellSeed,
  isFullScopeEvent,
  loadCargoPackages,
  packageForPath,
  scopeEventForGithubEvent,
  type CargoPackageInfo,
} from "./affected-packages.ts";

const PACKAGES: CargoPackageInfo[] = [
  { name: "tauri-app", manifestDir: "src-tauri", dependencies: ["ledger-a", "ledger-b"] },
  { name: "ledger-a", manifestDir: "src-tauri/crates/a", dependencies: ["ledger-c"] },
  { name: "ledger-b", manifestDir: "src-tauri/crates/b", dependencies: [] },
  { name: "ledger-c", manifestDir: "src-tauri/crates/c", dependencies: [] },
];

const FULL_CLIPPY = [
  "cargo",
  "clippy",
  "--workspace",
  "--all-targets",
  "--all-features",
  "--",
  "-D",
  "warnings",
];

describe("CI 事件到后端测试范围事件的映射（issue #2670）", () => {
  it("push→main-push 与 schedule 为全量事件，pull_request 为定向，其余为 local", () => {
    expect(scopeEventForGithubEvent("push")).toBe("main-push");
    expect(scopeEventForGithubEvent("schedule")).toBe("schedule");
    expect(scopeEventForGithubEvent("pull_request")).toBe("pull-request");
    expect(scopeEventForGithubEvent("workflow_dispatch")).toBe("local");
    expect(scopeEventForGithubEvent("pull-request")).toBe("pull-request");
    expect(isFullScopeEvent(scopeEventForGithubEvent("push"))).toBe(true);
    expect(isFullScopeEvent(scopeEventForGithubEvent("schedule"))).toBe(true);
    expect(isFullScopeEvent(scopeEventForGithubEvent("pull_request"))).toBe(false);
    expect(isFullScopeEvent(undefined)).toBe(false);
  });
});

describe("受影响包计算（issue #2446）", () => {
  it("路径→包取最长清单目录前缀，src-tauri 其余路径归壳包", () => {
    expect(packageForPath("src-tauri/crates/a/src/lib.rs", PACKAGES)?.name).toBe("ledger-a");
    expect(packageForPath("src-tauri/src/main.rs", PACKAGES)?.name).toBe("tauri-app");
    expect(packageForPath("src-tauri/tauri.conf.json", PACKAGES)?.name).toBe("tauri-app");
    expect(packageForPath("src/components/Foo.vue", PACKAGES)).toBeNull();
  });

  it("反向依赖闭包：改叶子包带出全部传递依赖者（含壳）", () => {
    expect(affectedPackages(["src-tauri/crates/c/src/lib.rs"], PACKAGES)).toEqual([
      "ledger-a",
      "ledger-c",
      "tauri-app",
    ]);
    expect(affectedPackages(["src-tauri/crates/a/src/lib.rs"], PACKAGES)).toEqual([
      "ledger-a",
      "tauri-app",
    ]);
    expect(affectedPackages(["src-tauri/src/main.rs"], PACKAGES)).toEqual(["tauri-app"]);
  });

  it("无后端种子或空清单 → null（调用方全量）", () => {
    expect(affectedPackages(["src/components/Foo.vue"], PACKAGES)).toBeNull();
    expect(affectedPackages([], PACKAGES)).toBeNull();
    expect(affectedPackages(["src-tauri/src/main.rs"], [])).toBeNull();
  });

  it("hasShellSeed：壳路径为真、域路径为假", () => {
    expect(hasShellSeed(["src-tauri/src/main.rs"], PACKAGES)).toBe(true);
    expect(hasShellSeed(["src-tauri/crates/a/src/lib.rs"], PACKAGES)).toBe(false);
  });

  it("clippyArgvForPaths：域改动定向 -p 闭包，壳改动/强制/不可用回退 workspace", () => {
    expect(clippyArgvForPaths(["src-tauri/crates/c/src/lib.rs"], PACKAGES, false)).toEqual([
      "cargo",
      "clippy",
      "-p",
      "ledger-a",
      "-p",
      "ledger-c",
      "-p",
      "tauri-app",
      "--all-targets",
      "--all-features",
      "--",
      "-D",
      "warnings",
    ]);
    expect(clippyArgvForPaths(["src-tauri/src/main.rs"], PACKAGES, false)).toEqual(FULL_CLIPPY);
    expect(clippyArgvForPaths(["src-tauri/crates/c/src/lib.rs"], PACKAGES, true)).toEqual(
      FULL_CLIPPY,
    );
    expect(clippyArgvForPaths(["src-tauri/crates/c/src/lib.rs"], null, false)).toEqual(FULL_CLIPPY);
    expect(clippyArgvForPaths([], PACKAGES, false)).toEqual(FULL_CLIPPY);
  });

  it("loadCargoPackages：真实工作区成员可加载且清单目录在 src-tauri 下", () => {
    const packages = loadCargoPackages(process.cwd());
    expect(packages).not.toBeNull();
    const names = (packages ?? []).map((pkg) => pkg.name);
    expect(names).toContain("tauri-app");
    expect(names).toContain("ledger-infra");
    const manifestDirs = (packages ?? []).map((pkg) => pkg.manifestDir);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(manifestDirs).size).toBe(manifestDirs.length);
    for (const pkg of packages ?? []) {
      expect(pkg.manifestDir.startsWith("src-tauri")).toBe(true);
    }
  });
});
