#!/usr/bin/env bun

import { YAML } from "bun";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readDirEntries } from "./gate-primitives.ts";

export interface VersionSourceReading {
  file: string;
  version: string | null;
  problem: string | null;
}

export const VERSION_SOURCES: readonly string[] = [
  "package.json",
  "src-tauri/tauri.conf.json",
  "src-tauri/Cargo.toml",
];

function readJsonVersion(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const version = (parsed as { version?: unknown }).version;
  return typeof version === "string" && version !== "" ? version : null;
}

function readCargoPackageVersion(text: string): string | null {
  let inPackage = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inPackage = line === "[package]";
      continue;
    }
    if (!inPackage) continue;
    const match = /^version\s*=\s*"([^"]+)"/.exec(line);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

export function readVersionSources(root: string): VersionSourceReading[] {
  return VERSION_SOURCES.map((file) => {
    const path = join(root, file);
    if (!existsSync(path)) {
      return { file, version: null, problem: "文件不存在" };
    }
    const text = readFileSync(path, "utf8");
    const version = file.endsWith(".toml") ? readCargoPackageVersion(text) : readJsonVersion(text);
    return version === null
      ? { file, version: null, problem: "读不出顶层 version 字段" }
      : { file, version, problem: null };
  });
}

export function versionProblems(readings: readonly VersionSourceReading[]): string[] {
  const problems: string[] = [];
  for (const reading of readings) {
    if (reading.problem !== null) {
      problems.push(`${reading.file}：${reading.problem}`);
    }
  }
  const versions = new Set(readings.map((r) => r.version).filter((v): v is string => v !== null));
  if (versions.size > 1) {
    problems.push(
      `版本号不一致：${readings
        .map((r) => `${r.file}=${r.version ?? "（读不出）"}`)
        .join(
          " / ",
        )}（三处必须相等：任一文件漏改都会让「关于」页、更新比较与安装包声明各说一个数）`,
    );
  }
  return problems;
}

const PINNED_PACKAGE_MANAGER = /^pnpm@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function packageManagerProblems(root: string): string[] {
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch {
    return ["package.json：JSON 不可解析，无法读取 packageManager 字段"];
  }
  if (typeof parsed !== "object" || parsed === null) {
    return ["package.json：顶层不是 JSON 对象，无法读取 packageManager 字段"];
  }
  const pm = (parsed as { packageManager?: unknown }).packageManager;
  if (typeof pm !== "string" || pm === "") {
    return ["package.json：缺少 packageManager 字段（须显式锁定精确版本，如 pnpm@12.1.0）"];
  }
  if (!PINNED_PACKAGE_MANAGER.test(pm)) {
    return [
      `package.json：packageManager 未精确锁定 pnpm@x.y.z（实际=${pm}，禁止 semver 范围与模糊通配）`,
    ];
  }
  return [];
}

const BUN_SHELL_SCRIPTS: readonly string[] = ["scripts/check.sh", "scripts/test.sh"];
const BUN_FIXED_PATTERN = /CI 固定 ([^\s)）"']+)/;
const EXACT_SEMVER = /^\d+\.\d+\.\d+$/;

interface WorkflowStep {
  name?: unknown;
  uses?: unknown;
  with?: unknown;
  run?: unknown;
}

interface WorkflowJob {
  with?: unknown;
  steps?: unknown;
}

interface ParsedWorkflow {
  file: string;
  doc: {
    jobs?: Record<string, WorkflowJob>;
  };
}

function readShellFixedBunVersion(root: string, rel: string, problems: string[]): string | null {
  const fullPath = join(root, rel);
  if (!existsSync(fullPath)) {
    problems.push(`${rel}：文件不存在，无法读取 Bun 固定版本`);
    return null;
  }
  const match = BUN_FIXED_PATTERN.exec(readFileSync(fullPath, "utf8"));
  if (!match?.[1]) {
    problems.push(`${rel}：未声明「CI 固定 <version>」Bun 版本`);
    return null;
  }
  const version = match[1];
  if (!EXACT_SEMVER.test(version)) {
    problems.push(`${rel}：Bun 固定版本须为精确 x.y.z（实际=${version}）`);
    return null;
  }
  return version;
}

function loadWorkflows(root: string, problems: string[]): ParsedWorkflow[] {
  const workflowsDir = join(root, ".github/workflows");
  if (!existsSync(workflowsDir)) {
    problems.push(".github/workflows：目录不存在");
    return [];
  }
  const ymlFiles = readDirEntries(workflowsDir).filter(
    (entry) => entry.isFile && entry.name.endsWith(".yml"),
  );
  if (ymlFiles.length === 0) {
    problems.push(".github/workflows：未找到任何 .yml 工作流文件");
    return [];
  }
  const loaded: ParsedWorkflow[] = [];
  for (const entry of ymlFiles) {
    const rel = `.github/workflows/${entry.name}`;
    try {
      const parsed = YAML.parse(readFileSync(join(workflowsDir, entry.name), "utf8"));
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        problems.push(`${rel}：工作流顶层须为 YAML 对象`);
        continue;
      }
      loaded.push({ file: rel, doc: parsed as ParsedWorkflow["doc"] });
    } catch (err) {
      problems.push(`${rel}：YAML 不可解析（${String(err)}）`);
    }
  }
  return loaded;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSetupBunStep(uses: unknown): boolean {
  return (
    typeof uses === "string" &&
    (uses === "oven-sh/setup-bun" || uses.startsWith("oven-sh/setup-bun@"))
  );
}

function checkBunVersionAlignment(
  root: string,
  workflows: readonly ParsedWorkflow[],
  problems: string[],
): void {
  const shellVersions: { file: string; version: string | null }[] = BUN_SHELL_SCRIPTS.map(
    (file) => ({
      file,
      version: readShellFixedBunVersion(root, file, problems),
    }),
  );
  const validShell = shellVersions.filter(
    (item): item is { file: string; version: string } => item.version !== null,
  );
  const distinctShell = new Set(validShell.map((item) => item.version));
  if (distinctShell.size > 1) {
    problems.push(
      `Bun 固定版本在脚本间不一致：${shellVersions.map((s) => `${s.file}=${s.version ?? "（缺失）"}`).join(" / ")}`,
    );
  }
  const expectedBun =
    validShell.length === BUN_SHELL_SCRIPTS.length && distinctShell.size === 1
      ? (validShell[0]?.version ?? null)
      : null;

  let bunDeclarationCount = 0;
  for (const wf of workflows) {
    if (!isRecord(wf.doc.jobs)) continue;
    for (const [jobId, job] of Object.entries(wf.doc.jobs)) {
      if (!isRecord(job)) continue;
      if (isRecord(job.with) && "bun-version" in job.with) {
        bunDeclarationCount++;
        const actual = String(job.with["bun-version"]);
        if (expectedBun !== null && actual !== expectedBun) {
          problems.push(
            `${wf.file}（job ${jobId}）：bun-version=${actual} 与脚本固定版本（${expectedBun}）不一致`,
          );
        }
      }
      if (!Array.isArray(job.steps)) continue;
      for (const rawStep of job.steps) {
        if (!isRecord(rawStep)) continue;
        const step = rawStep as WorkflowStep;
        const withMap = isRecord(step.with) ? step.with : null;
        if (isSetupBunStep(step.uses)) {
          if (
            !withMap ||
            !("bun-version" in withMap) ||
            withMap["bun-version"] === undefined ||
            withMap["bun-version"] === null ||
            withMap["bun-version"] === ""
          ) {
            problems.push(`${wf.file}（job ${jobId}）：setup-bun 步骤缺少 bun-version 锁定`);
            continue;
          }
        }
        if (withMap && "bun-version" in withMap) {
          bunDeclarationCount++;
          const actual = String(withMap["bun-version"]);
          if (expectedBun !== null && actual !== expectedBun) {
            problems.push(
              `${wf.file}（job ${jobId}）：bun-version=${actual} 与脚本固定版本（${expectedBun}）不一致`,
            );
          }
        }
      }
    }
  }
  if (workflows.length > 0 && bunDeclarationCount === 0) {
    problems.push(".github/workflows/*.yml：未找到任何 bun-version 声明");
  }
}

function isPnpmSetupStep(uses: unknown): boolean {
  return typeof uses === "string" && (uses === "pnpm/setup" || uses.startsWith("pnpm/setup@"));
}

const PNPM_FLAGS_WITH_ARG = new Set(["-C", "--dir", "-F", "--filter", "--reporter", "--loglevel"]);
const ENV_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*=/;

function splitShellSegments(script: string): string[][] {
  const joined = script.replace(/\\\r?\n/g, " ");
  const segments: string[][] = [];
  let tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  const flushToken = (): void => {
    if (current.length > 0) {
      tokens.push(current);
      current = "";
    }
  };
  const flushSegment = (): void => {
    flushToken();
    if (tokens.length > 0) {
      segments.push(tokens);
      tokens = [];
    }
  };

  for (let i = 0; i < joined.length; i++) {
    const ch = joined[i] as string;
    if (quote !== null) {
      if (ch === "\\" && quote === '"' && i + 1 < joined.length) {
        current += joined[i + 1];
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "\\" && i + 1 < joined.length) {
      current += joined[i + 1];
      i++;
      continue;
    }
    if (ch === "#") {
      const prev = i > 0 ? joined[i - 1] : "\n";
      if (
        current === "" &&
        (prev === "\n" ||
          prev === " " ||
          prev === "\t" ||
          prev === ";" ||
          prev === "&" ||
          prev === "|")
      ) {
        const nl = joined.indexOf("\n", i);
        i = nl === -1 ? joined.length : nl - 1;
        continue;
      }
    }
    if (ch === "\n" || ch === ";") {
      flushSegment();
      continue;
    }
    if ((ch === "&" || ch === "|") && joined[i + 1] === ch) {
      flushSegment();
      i++;
      continue;
    }
    if (ch === "|") {
      flushSegment();
      continue;
    }
    if (/\s/.test(ch)) {
      flushToken();
      continue;
    }
    current += ch;
  }
  flushSegment();
  return segments;
}

function isExplicitPnpmInstall(tokens: readonly string[]): boolean {
  let idx = 0;
  while (idx < tokens.length && ENV_PREFIX.test(tokens[idx] ?? "")) idx++;
  if (tokens[idx] !== "pnpm") return false;
  idx++;
  while (idx < tokens.length) {
    const tok = tokens[idx] ?? "";
    if (tok === "--") return false;
    if (PNPM_FLAGS_WITH_ARG.has(tok)) {
      idx += 2;
      continue;
    }
    if (tok.startsWith("-")) {
      idx++;
      continue;
    }
    return tok === "install";
  }
  return false;
}

function hasFrozenLockfileFlag(tokens: readonly string[]): boolean {
  let frozen = false;
  for (const tok of tokens) {
    if (tok === "--frozen-lockfile" || tok === "--frozen-lockfile=true") frozen = true;
    if (tok === "--frozen-lockfile=false" || tok === "--no-frozen-lockfile") return false;
  }
  return frozen;
}

function checkWorkflowPnpmLockfile(workflows: readonly ParsedWorkflow[], problems: string[]): void {
  let pnpmSetupCount = 0;
  for (const wf of workflows) {
    if (!isRecord(wf.doc.jobs)) continue;
    for (const [jobId, job] of Object.entries(wf.doc.jobs)) {
      if (!isRecord(job) || !Array.isArray(job.steps)) continue;
      for (const rawStep of job.steps) {
        if (!isRecord(rawStep)) continue;
        const step = rawStep as WorkflowStep;
        if (isPnpmSetupStep(step.uses)) {
          pnpmSetupCount++;
          const withMap = isRecord(step.with) ? step.with : null;
          if (!withMap || withMap["require-lockfile"] !== true) {
            problems.push(
              `${wf.file}（job ${jobId}）：pnpm/setup 步骤必须声明 require-lockfile: true`,
            );
          }
        }
        if (typeof step.run === "string") {
          for (const segment of splitShellSegments(step.run)) {
            if (!isExplicitPnpmInstall(segment)) continue;
            if (!hasFrozenLockfileFlag(segment)) {
              problems.push(
                `${wf.file}（job ${jobId}）：显式 pnpm install 必须携带 --frozen-lockfile（实际：${segment.join(" ")}）`,
              );
            }
          }
        }
      }
    }
  }
  if (workflows.length > 0 && pnpmSetupCount === 0) {
    problems.push(".github/workflows/*.yml：未找到任何 pnpm/setup 步骤");
  }
}

function main(): void {
  const root = process.argv[2] ?? fileURLToPath(new URL("..", import.meta.url));
  const readings = readVersionSources(root);
  const problems = [...versionProblems(readings), ...packageManagerProblems(root)];
  const workflows = loadWorkflows(root, problems);
  checkBunVersionAlignment(root, workflows, problems);
  checkWorkflowPnpmLockfile(workflows, problems);

  if (problems.length > 0) {
    for (const problem of problems) console.error(`版本元数据一致性：${problem}`);
    console.error(`❌ 版本元数据一致性检查失败：${problems.length} 处问题（见 issue #1957）`);
    process.exit(1);
  }

  const version = readings[0]?.version ?? "";
  console.log(
    `✓ 版本元数据一致：${version}（${VERSION_SOURCES.join(" / ")}）——` +
      `「关于」页、更新比较与安装包声明同源`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
