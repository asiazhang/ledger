#!/usr/bin/env bun

import { spawn } from "node:child_process";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

interface GateResult {
  readonly entry: GateMount;
  readonly ok: boolean;
  readonly ms: number;
  readonly output: string;
}

function runGate(entry: GateMount): Promise<GateResult> {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const argv = entry.command.slice(1);
    const child = spawn(entry.command[0] ?? "", argv, {
      cwd: join(ROOT, entry.cwd ?? "."),
      env: { ...process.env, ...entry.env },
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
          record(await runGate(entry), options.verbose);
        }
      }),
    );
  };

  const runCargoLane = async (): Promise<void> => {
    for (const entry of cargo) {
      if (stopped) return;
      record(await runGate(entry), options.verbose);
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
