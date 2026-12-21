#!/usr/bin/env bun

import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  clippyArgvForPaths,
  loadCargoPackages,
  type CargoPackageInfo,
} from "./affected-packages.ts";
import { humanLines, resolveWorkingTreeSelection } from "./change-scope.ts";
import { GATE_MOUNTS, type GateMount } from "./gate-mounts.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const USAGE =
  "用法: ./scripts/check.sh [--full] [--only <gate-id>] [--list] [--jobs <n>] [--verbose] [--fail-fast]";

interface CliOptions {
  readonly full: boolean;
  readonly only: string | null;
  readonly list: boolean;
  readonly jobs: number;
  readonly verbose: boolean;
  readonly failFast: boolean;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let full = false;
  let only: string | null = null;
  let list = false;
  let jobs = Math.max(1, cpus().length);
  let verbose = false;
  let failFast = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--full") full = true;
    else if (arg === "--only") {
      const value = argv[i + 1];
      if (value === undefined || value === "") throw new Error("--only 缺少门 id");
      only = value;
      i += 1;
    } else if (arg === "--list") list = true;
    else if (arg === "--jobs") {
      const value = argv[i + 1];
      const parsed = value === undefined ? Number.NaN : Number(value);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error("--jobs 需要正整数");
      }
      jobs = parsed;
      i += 1;
    } else if (arg === "--verbose") verbose = true;
    else if (arg === "--fail-fast") failFast = true;
    else throw new Error(`未知参数: ${arg}（${USAGE}）`);
  }
  return { full, only, list, jobs, verbose, failFast };
}

export function commandDisplay(entry: GateMount): string {
  const argv = entry.command.join(" ");
  const envPrefix = Object.entries(entry.env ?? {})
    .map(([key, value]) => `${key}='${value}'`)
    .join(" ");
  const withEnv = envPrefix === "" ? argv : `${envPrefix} ${argv}`;
  const body = entry.cwd === undefined ? withEnv : `( cd ${entry.cwd} && ${withEnv} )`;
  return entry.lane === "cargo" ? `${body} [cargo-serial]` : body;
}

export function partitionLanes(entries: readonly GateMount[]): {
  parallel: GateMount[];
  cargo: GateMount[];
} {
  return {
    parallel: entries.filter((entry) => entry.lane !== "cargo"),
    cargo: entries.filter((entry) => entry.lane === "cargo"),
  };
}

export interface ScriptFileInput {
  readonly path: string;
  readonly content: string;
}

function resolveRelativeImport(importerPath: string, specifier: string): string {
  const joined = posix.normalize(posix.join(posix.dirname(importerPath), specifier));
  if (joined.endsWith(".ts")) return joined;
  if (specifier.endsWith("/")) return posix.join(joined, "index.ts");
  return `${joined}.ts`;
}

export function relativeImportsOf(content: string): string[] {
  const specifiers: string[] = [];
  const re = /(?:from\s+|import\s+|require\s*\()\s*["'](\.[^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    if (match[1] !== undefined) specifiers.push(match[1]);
  }
  return specifiers;
}

export function affectedTestFiles(
  changedPaths: readonly string[],
  files: readonly ScriptFileInput[],
): string[] {
  const importersOf = new Map<string, string[]>();
  const addEdge = (imported: string, importer: string): void => {
    if (imported === importer) return;
    const importers = importersOf.get(imported) ?? [];
    if (!importers.includes(importer)) importers.push(importer);
    importersOf.set(imported, importers);
  };
  const byBasename = new Map<string, string[]>();
  for (const file of files) {
    const base = posix.basename(file.path);
    const paths = byBasename.get(base) ?? [];
    paths.push(file.path);
    byBasename.set(base, paths);
  }
  for (const file of files) {
    for (const specifier of relativeImportsOf(file.content)) {
      addEdge(resolveRelativeImport(file.path, specifier), file.path);
    }
    const literals = file.content.matchAll(/["'`]([^"'`\n]+)["'`]/g);
    for (const literal of literals) {
      const text = literal[1] ?? "";
      if (!text.endsWith(".ts")) continue;
      const base = posix.basename(text);
      for (const target of byBasename.get(base) ?? []) addEdge(target, file.path);
    }
  }
  const visited = new Set<string>();
  const queue: string[] = changedPaths.map((path) => path.replace(/^\.\//, ""));
  while (queue.length > 0) {
    const current = queue.shift() ?? "";
    if (visited.has(current)) continue;
    visited.add(current);
    for (const importer of importersOf.get(current) ?? []) queue.push(importer);
  }
  return [...visited].filter((path) => path.endsWith(".test.ts")).sort();
}

export function resolveScopedBunTest(
  changedPaths: readonly string[],
  files: readonly ScriptFileInput[],
  full: boolean,
): string[] | null {
  const allTests = ["bun", "test", "--parallel", "scripts/"];
  if (full) return allTests;
  if (changedPaths.some((path) => !path.startsWith("scripts/"))) return allTests;
  if (changedPaths.some((path) => path.startsWith("scripts/") && !path.endsWith(".ts"))) {
    return allTests;
  }
  const affected = affectedTestFiles(changedPaths, files);
  return affected.length === 0 ? null : ["bun", "test", "--parallel", ...affected];
}

function loadScriptFiles(): ScriptFileInput[] {
  const scriptsDir = join(ROOT, "scripts");
  const files: ScriptFileInput[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (entry.isFile() && entry.name.endsWith(".ts")) {
        files.push({
          path: fullPath.slice(ROOT.length + 1).replace(/\\/g, "/"),
          content: readFileSync(fullPath, "utf8"),
        });
      }
    }
  };
  walk(scriptsDir);
  return files;
}

interface GateResult {
  readonly entry: GateMount;
  readonly ok: boolean;
  readonly ms: number;
  readonly output: string;
}

function runGate(
  entry: GateMount,
  argvOverride?: readonly string[],
  envExtra?: Readonly<Record<string, string>>,
): Promise<GateResult> {
  const command = argvOverride ?? entry.command;
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const argv = command.slice(1);
    const child = spawn(command[0] ?? "", argv, {
      cwd: join(ROOT, entry.cwd ?? "."),
      env: { ...process.env, ...entry.env, ...envExtra },
    });
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("error", (error) => {
      resolvePromise({
        entry,
        ok: false,
        ms: Date.now() - started,
        output: `${output}\n✗ 门进程启动失败: ${error.message}\n`,
      });
    });
    child.on("close", (code) => {
      resolvePromise({
        entry,
        ok: code === 0,
        ms: Date.now() - started,
        output,
      });
    });
  });
}

let cachedCargoPackagesValue: CargoPackageInfo[] | null | undefined;

function cachedCargoPackages(): CargoPackageInfo[] | null {
  cachedCargoPackagesValue ??= loadCargoPackages(ROOT);
  return cachedCargoPackagesValue;
}

function dispatchGate(
  entry: GateMount,
  changedPaths: readonly string[],
  full: boolean,
  selectionFull: boolean,
): Promise<GateResult> {
  if (entry.id === "clippy") {
    const argv = clippyArgvForPaths(changedPaths, cachedCargoPackages(), full || selectionFull);
    return runGate(entry, argv);
  }
  if (entry.id !== "bun-test-scripts") return runGate(entry);
  const argv = resolveScopedBunTest(changedPaths, loadScriptFiles(), full);
  if (argv === null) {
    return Promise.resolve({
      entry,
      ok: true,
      ms: 0,
      output: "无受影响测试文件，本次跳过（scripts/*.ts 改动无测试依赖）\n",
    });
  }
  return runGate(entry, argv, { CHECK_GATE_BUN_TEST_RUNNING: "1" });
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

function printResult(result: GateResult, verbose: boolean): void {
  const label = `${result.entry.name} (${result.entry.id})`;
  if (result.ok) {
    console.log(`✓ ${label} ${formatSeconds(result.ms)}`);
    if (verbose && result.output.trim() !== "") {
      console.log(result.output.trimEnd());
    }
    return;
  }
  console.log(`✗ ${label} ${formatSeconds(result.ms)}`);
  if (result.output.trim() !== "") {
    console.log(result.output.trimEnd());
  }
}

async function main(): Promise<void> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }

  if (options.only !== null && !GATE_MOUNTS.some((entry) => entry.id === options.only)) {
    console.error(
      `未知门 id: ${options.only}（可选: ${GATE_MOUNTS.map((entry) => entry.id).join(" ")}）`,
    );
    process.exit(2);
  }

  const selection = options.only === null ? resolveWorkingTreeSelection(ROOT, options.full) : null;
  const selectedIds =
    options.only !== null ? new Set([options.only]) : new Set(selection?.gates ?? []);
  const selected = GATE_MOUNTS.filter((entry) => selectedIds.has(entry.id));

  if (options.list) {
    for (const entry of selected) {
      console.log(`${entry.id}\t${entry.name}\t${commandDisplay(entry)}`);
    }
    return;
  }

  if (selection !== null) {
    for (const line of humanLines(selection)) console.log(line);
    for (const entry of GATE_MOUNTS) {
      if (!selectedIds.has(entry.id)) {
        console.log(`skip ${entry.name} (${entry.id})（未入选：变动集未含其触发桶）`);
      }
    }
  }

  if (selected.length === 0) {
    console.log("✅ 无变动，无门入选");
    return;
  }

  const scopedSelection = selection ?? resolveWorkingTreeSelection(ROOT, false);
  const scopedPaths = scopedSelection.paths;
  const { parallel, cargo } = partitionLanes(selected);
  const failures: GateResult[] = [];
  let stopped = false;

  const record = (result: GateResult, verbose: boolean): void => {
    printResult(result, verbose);
    if (!result.ok) {
      failures.push(result);
      if (options.failFast) stopped = true;
    }
  };

  const runParallel = async (): Promise<void> => {
    let cursor = 0;
    const width = Math.max(1, Math.min(options.jobs, parallel.length));
    await Promise.all(
      Array.from({ length: width }, async () => {
        for (;;) {
          if (stopped) return;
          const index = cursor;
          cursor += 1;
          const entry = parallel[index];
          if (entry === undefined) return;
          record(
            await dispatchGate(entry, scopedPaths, options.full, scopedSelection.full),
            options.verbose,
          );
        }
      }),
    );
  };

  const runCargoLane = async (): Promise<void> => {
    for (const entry of cargo) {
      if (stopped) return;
      record(
        await dispatchGate(entry, scopedPaths, options.full, scopedSelection.full),
        options.verbose,
      );
    }
  };

  await Promise.all([runParallel(), runCargoLane()]);

  if (failures.length > 0) {
    console.error(`✗ ${failures.length} 道门失败:`);
    for (const failure of failures) {
      console.error(`  - ${failure.entry.name} (${failure.entry.id})`);
    }
    if (options.failFast && failures.length < selected.length) {
      console.error("  （--fail-fast：已停止派发剩余门）");
    }
    process.exit(1);
  }
  console.log(`✅ 所有检查通过（${selected.length} 道门）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
