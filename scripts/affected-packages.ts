#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { collectChangedPaths } from "./change-scope.ts";

export interface CargoPackageInfo {
  readonly name: string;
  readonly manifestDir: string;
  readonly dependencies: readonly string[];
}

const ROOT_PACKAGE_DIR = "src-tauri";

export function packageForPath(
  path: string,
  packages: readonly CargoPackageInfo[],
): CargoPackageInfo | null {
  const normalized = path.replace(/^\.\//, "");
  let best: CargoPackageInfo | null = null;
  for (const pkg of packages) {
    const prefix = pkg.manifestDir === "" ? "" : `${pkg.manifestDir}/`;
    if (prefix === "" || normalized.startsWith(prefix)) {
      if (best === null || pkg.manifestDir.length > best.manifestDir.length) best = pkg;
    }
  }
  return best;
}

export function affectedPackages(
  changedPaths: readonly string[],
  packages: readonly CargoPackageInfo[],
): string[] | null {
  const known = new Set(packages.map((pkg) => pkg.name));
  const seeds = new Set<string>();
  for (const rawPath of changedPaths) {
    const path = rawPath.replace(/^\.\//, "");
    if (!path.startsWith("src-tauri/")) continue;
    const pkg = packageForPath(path, packages);
    if (pkg === null) return null;
    seeds.add(pkg.name);
  }
  if (seeds.size === 0) return null;
  const dependentsOf = new Map<string, string[]>();
  for (const pkg of packages) {
    for (const dep of pkg.dependencies) {
      if (!known.has(dep)) continue;
      const dependents = dependentsOf.get(dep) ?? [];
      dependents.push(pkg.name);
      dependentsOf.set(dep, dependents);
    }
  }
  const closure = new Set<string>();
  const queue = [...seeds];
  while (queue.length > 0) {
    const current = queue.shift() ?? "";
    if (closure.has(current)) continue;
    closure.add(current);
    for (const dependent of dependentsOf.get(current) ?? []) queue.push(dependent);
  }
  return [...closure].sort();
}

export function hasShellSeed(
  changedPaths: readonly string[],
  packages: readonly CargoPackageInfo[],
): boolean {
  for (const rawPath of changedPaths) {
    const path = rawPath.replace(/^\.\//, "");
    if (!path.startsWith("src-tauri/")) continue;
    const pkg = packageForPath(path, packages);
    if (pkg !== null && pkg.manifestDir === ROOT_PACKAGE_DIR) return true;
  }
  return false;
}

export function clippyArgvForPaths(
  changedPaths: readonly string[],
  packages: readonly CargoPackageInfo[] | null,
  forceFull: boolean,
): string[] {
  const full = [
    "cargo",
    "clippy",
    "--workspace",
    "--all-targets",
    "--all-features",
    "--",
    "-D",
    "warnings",
  ];
  if (forceFull || packages === null) return full;
  if (hasShellSeed(changedPaths, packages)) return full;
  const affected = affectedPackages(changedPaths, packages);
  if (affected === null) return full;
  return [
    "cargo",
    "clippy",
    ...affected.flatMap((name) => ["-p", name]),
    "--all-targets",
    "--all-features",
    "--",
    "-D",
    "warnings",
  ];
}

export function loadCargoPackages(rootDir: string): CargoPackageInfo[] | null {
  const result = spawnSync(
    "cargo",
    [
      "metadata",
      "--format-version",
      "1",
      "--no-deps",
      "--manifest-path",
      join(rootDir, "src-tauri", "Cargo.toml"),
    ],
    { cwd: rootDir, encoding: "utf8" },
  );
  if (result.status !== 0 || result.stdout === undefined) return null;
  try {
    const metadata = JSON.parse(result.stdout) as {
      packages?: {
        id: string;
        name: string;
        manifest_path: string;
        dependencies?: { name: string; kind: string | null }[];
      }[];
      workspace_members?: string[];
    };
    const memberIds = new Set(metadata.workspace_members ?? []);
    const packages = (metadata.packages ?? []).filter(
      (pkg) => memberIds.size === 0 || memberIds.has(pkg.id),
    );
    return packages.map((pkg) => ({
      name: pkg.name,
      manifestDir: relative(rootDir, dirname(pkg.manifest_path)).replace(/\\/g, "/"),
      dependencies: (pkg.dependencies ?? [])
        .filter((dep) => dep.kind === null || dep.kind === "build")
        .map((dep) => dep.name),
    }));
  } catch {
    return null;
  }
}

export type BackendScopeEvent = "main-push" | "schedule" | "pull-request" | "local";

export function scopeEventForGithubEvent(eventName: string): BackendScopeEvent {
  if (eventName === "push" || eventName === "main-push") return "main-push";
  if (eventName === "schedule") return "schedule";
  if (eventName === "pull_request" || eventName === "pull-request") return "pull-request";
  return "local";
}

export function isFullScopeEvent(event: BackendScopeEvent | undefined): boolean {
  return event === "main-push" || event === "schedule";
}

export function computeAffectedPackages(rootDir: string): string[] | null {
  let changedPaths: string[];
  try {
    changedPaths = collectChangedPaths({ base: null, ci: false, cwd: rootDir });
  } catch {
    return null;
  }
  const packages = loadCargoPackages(rootDir);
  if (packages === null) return null;
  return affectedPackages(changedPaths, packages);
}

interface ClippyCliOptions {
  readonly forceFull: boolean;
  readonly event: BackendScopeEvent | undefined;
  readonly base: string | null;
  readonly paths: string[] | null;
}

export function parseClippyArgs(argv: readonly string[]): ClippyCliOptions {
  let forceFull = false;
  let event: BackendScopeEvent | undefined;
  let base: string | null = null;
  let paths: string[] | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--full" || arg === "--all") {
      forceFull = true;
    } else if (arg === "--event") {
      const value = argv[index + 1];
      if (value === undefined || value === "") throw new Error("--event 缺少事件参数");
      event = scopeEventForGithubEvent(value);
      index += 1;
    } else if (arg.startsWith("--event=")) {
      event = scopeEventForGithubEvent(arg.slice("--event=".length));
    } else if (arg === "--base") {
      const value = argv[index + 1];
      if (value === undefined || value === "") {
        base = null;
      } else {
        base = value;
        index += 1;
      }
    } else if (arg.startsWith("--base=")) {
      base = arg.slice("--base=".length) || null;
    } else if (arg === "--paths") {
      const value = argv[index + 1];
      if (value === undefined || value === "") throw new Error("--paths 缺少路径参数");
      paths = value.split(",").filter((entry) => entry !== "");
      index += 1;
    } else if (arg.startsWith("--paths=")) {
      paths = arg
        .slice("--paths=".length)
        .split(",")
        .filter((entry) => entry !== "");
    } else {
      throw new Error(
        `未知参数: ${arg}（用法: affected-packages.ts clippy [--full|--all] [--event <main-push|schedule|pull-request|local|push|pull_request>] [--base <ref>] [--paths <逗号分隔路径>]）`,
      );
    }
  }
  return { forceFull, event, base, paths };
}

function runClippy(root: string, options: ClippyCliOptions): number {
  let forceFull = options.forceFull || isFullScopeEvent(options.event);
  let changedPaths: string[] = [];
  if (!forceFull) {
    try {
      changedPaths =
        options.paths ??
        collectChangedPaths({ base: options.base, ci: options.base !== null, cwd: root });
    } catch (error) {
      console.error(
        `· clippy 变动路径收集失败，按全量执行：${error instanceof Error ? error.message : String(error)}`,
      );
      forceFull = true;
    }
  }
  const argv = clippyArgvForPaths(changedPaths, loadCargoPackages(root), forceFull);
  console.log(`▶ clippy（${forceFull ? "全量" : "定向"}）：${argv.join(" ")}`);
  const result = spawnSync(argv[0] ?? "cargo", argv.slice(1), {
    cwd: join(root, ROOT_PACKAGE_DIR),
    stdio: "inherit",
  });
  return result.status ?? 1;
}

async function main(): Promise<void> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (process.argv[2] === "clippy") {
    let options: ClippyCliOptions;
    try {
      options = parseClippyArgs(process.argv.slice(3));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(2);
    }
    process.exit(runClippy(root, options));
  }
  const affected = computeAffectedPackages(root);
  console.log(affected === null ? "" : affected.join(" "));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
