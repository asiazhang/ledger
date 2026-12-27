#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { GATE_BUCKETS, GATE_MOUNTS, type GateBucket } from "./gate-mounts.ts";

export type ChangeBucket = GateBucket;

export interface ChangedSelection {
  readonly buckets: GateBucket[];
  readonly gates: string[];
  readonly full: boolean;
  readonly fullReason: string | null;
  readonly paths: string[];
}

const STATIC_ONLY_PATHS: readonly string[] = ["scripts/gate-mounts.ts", "scripts/change-scope.ts"];

const STATIC_ONLY_BUCKETS: readonly GateBucket[] = ["frontend", "scripts", "docs", "ci"];

const BUILD_YML_PATH = ".github/workflows/build.yml";

const DOC_ROOT_PATHS: readonly string[] = [
  "AGENTS.md",
  "CONTEXT-MAP.md",
  "CHANGELOG.md",
  "README.md",
  ".gitignore",
  ".gitattributes",
  "LICENSE",
];

const FRONTEND_ROOT_FILES: readonly string[] = [
  "index.html",
  "vite.config.ts",
  "vitest.config.ts",
  "vitest.bench.config.ts",
  "tsconfig.json",
  "tsconfig.node.json",
  ".oxfmtrc.json",
];

const SHARED_ROOT_FILES: readonly string[] = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
];

export function bucketsForPath(path: string): GateBucket[] | null {
  const normalized = path.replace(/^\.\//, "");
  if (STATIC_ONLY_PATHS.includes(normalized)) return [...STATIC_ONLY_BUCKETS];
  if (normalized === BUILD_YML_PATH) return ["ci", "backend"];
  if (SHARED_ROOT_FILES.includes(normalized)) return ["frontend", "scripts"];
  if (normalized === "tsconfig.scripts.json") return ["scripts"];
  if (normalized.startsWith("scripts/")) return ["scripts"];
  if (
    DOC_ROOT_PATHS.includes(normalized) ||
    normalized.startsWith("docs/") ||
    normalized.startsWith(".agents/")
  ) {
    return ["docs"];
  }
  if (
    normalized === ".kache.toml" ||
    normalized === ".run-release.json" ||
    normalized.startsWith(".github/") ||
    normalized.startsWith(".cargo/")
  ) {
    return ["ci"];
  }
  if (normalized.startsWith("src-tauri/")) return ["backend"];
  if (normalized.startsWith("apps/nsh-ui/ext/")) return ["backend", "nsh-ui"];
  if (normalized.startsWith("apps/nsh-ui/")) return ["frontend", "nsh-ui"];
  if (
    FRONTEND_ROOT_FILES.includes(normalized) ||
    normalized.startsWith("src/") ||
    normalized.startsWith("packages/") ||
    normalized.startsWith("prototypes/") ||
    normalized.startsWith("public/") ||
    normalized.startsWith("patches/")
  ) {
    return ["frontend"];
  }
  return null;
}

export function bucketForPath(path: string): GateBucket | null {
  return bucketsForPath(path)?.[0] ?? null;
}

function allGateIds(): string[] {
  return GATE_MOUNTS.map((entry) => entry.id);
}

function fullSelection(paths: string[], reason: string): ChangedSelection {
  return {
    buckets: [...GATE_BUCKETS],
    gates: allGateIds(),
    full: true,
    fullReason: reason,
    paths,
  };
}

export function selectForPaths(paths: string[]): ChangedSelection {
  if (paths.length === 0) {
    return { buckets: [], gates: [], full: false, fullReason: null, paths };
  }
  const buckets = new Set<GateBucket>();
  for (const path of paths) {
    const pathBuckets = bucketsForPath(path);
    if (pathBuckets === null) {
      return fullSelection(paths, `路径无法归类（全量回退）: ${path}`);
    }
    for (const bucket of pathBuckets) buckets.add(bucket);
  }
  const ordered = GATE_BUCKETS.filter((bucket) => buckets.has(bucket));
  const gates = GATE_MOUNTS.filter((entry) =>
    entry.triggers.some((trigger) => buckets.has(trigger)),
  ).map((entry) => entry.id);
  return { buckets: ordered, gates, full: false, fullReason: null, paths };
}

function gitOrThrow(args: string[], cwd: string): string {
  const safeDir = resolve(cwd).replace(/\\/g, "/");
  const result = spawnSync("git", ["-c", `safe.directory=${safeDir}`, ...args], {
    cwd,
    encoding: "utf8",
  });
  if (result.error !== undefined) {
    throw new Error(`git 执行失败（${args[0] ?? ""}）: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr ?? "").trim();
    throw new Error(
      `git ${args.join(" ")} 失败: ${detail === "" ? `exit ${result.status}` : detail}`,
    );
  }
  return result.stdout ?? "";
}

function linesOf(output: string): string[] {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

export interface CollectOptions {
  readonly base: string | null;
  readonly ci: boolean;
  readonly cwd: string;
}

export function collectChangedPaths(options: CollectOptions): string[] {
  if (options.ci) {
    if (options.base === null) throw new Error("CI 模式需要 --base <sha>");
    return linesOf(gitOrThrow(["diff", "--name-only", `${options.base}...HEAD`], options.cwd));
  }
  let base = options.base;
  if (base === null) {
    let found: string | null = null;
    for (const candidate of ["main", "origin/main", "master", "origin/master"]) {
      try {
        found = gitOrThrow(["merge-base", "HEAD", candidate], options.cwd).trim();
        break;
      } catch {
        found = null;
      }
    }
    if (found === null || found === "") {
      throw new Error("无法确定本地基准（main / origin/main / master 均不可用）");
    }
    base = found;
  }
  const tracked = linesOf(gitOrThrow(["diff", "--name-only", base], options.cwd));
  const untracked = linesOf(
    gitOrThrow(["ls-files", "--others", "--exclude-standard"], options.cwd),
  );
  return [...new Set([...tracked, ...untracked])].sort();
}

type OutputFormat = "human" | "json" | "gates" | "buckets" | "paths";

interface CliOptions {
  readonly all: boolean;
  readonly ci: boolean;
  readonly format: OutputFormat;
  readonly base: string | null;
}

function parseArgs(argv: string[]): CliOptions {
  let all = false;
  let ci = false;
  let format: OutputFormat = "human";
  let base: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--all") all = true;
    else if (arg === "--ci") ci = true;
    else if (arg === "--json") format = "json";
    else if (arg === "--gates") format = "gates";
    else if (arg === "--buckets") format = "buckets";
    else if (arg === "--paths") format = "paths";
    else if (arg === "--base") {
      const value = argv[i + 1];
      if (value === undefined || value === "") throw new Error("--base 缺少基准参数");
      base = value;
      i += 1;
    } else {
      throw new Error(
        `未知参数: ${arg}（用法: change-scope.ts [--all] [--ci] [--base <ref>] [--json|--gates|--buckets|--paths]）`,
      );
    }
  }
  return { all, ci, format, base };
}

export function humanLines(selection: ChangedSelection): string[] {
  if (!selection.full && selection.paths.length === 0) {
    return ["按变动选跑: 无变动，无门入选"];
  }
  if (selection.full) {
    return [
      `按变动选跑: 全量回退（${selection.fullReason ?? "未知原因"}），变动集 ${selection.paths.length} 路径，入选门 ${selection.gates.length}`,
    ];
  }
  return [
    `按变动选跑: 桶=[${selection.buckets.join(", ")}]，变动集 ${selection.paths.length} 路径`,
    `入选门: ${selection.gates.join(" ")}`,
  ];
}

function resolveSelection(options: CliOptions, cwd: string): ChangedSelection {
  if (options.all) return fullSelection([], "--all 强制全量");
  try {
    const paths = collectChangedPaths({ base: options.base, ci: options.ci, cwd });
    return selectForPaths(paths);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fullSelection([], `选择器失败（全量回退）: ${message}`);
  }
}

export function resolveWorkingTreeSelection(cwd: string, all: boolean): ChangedSelection {
  return resolveSelection({ all, ci: false, format: "human", base: null }, cwd);
}

async function main(): Promise<void> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const selection = resolveSelection(options, process.cwd());
  if (options.format === "json") {
    console.log(JSON.stringify(selection));
    return;
  }
  if (options.format === "gates") {
    for (const line of humanLines(selection)) console.error(line);
    console.log(selection.gates.join(" "));
    return;
  }
  if (options.format === "buckets") {
    for (const line of humanLines(selection)) console.error(line);
    console.log(selection.buckets.join(" "));
    return;
  }
  if (options.format === "paths") {
    for (const line of humanLines(selection)) console.error(line);
    for (const path of selection.paths) console.log(path);
    return;
  }
  for (const line of humanLines(selection)) console.log(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
