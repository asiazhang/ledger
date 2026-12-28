#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { lineAt, maskNonCode, RUST_EXTENSIONS, walkTextFiles } from "./gate-primitives.ts";

const DEFAULT_BACKEND_DIR = join(fileURLToPath(import.meta.url), "..", "..", "backend");

export const ALLOWED_BALANCE_CACHE_WRITER = "crates/accounts/src/balance.rs";

const TABLE_REF =
  "(?:\\\\?[\"'`]?\\w+\\\\?[\"'`]?\\s*\\.\\s*)?(?:\\\\?[\"'`])?\\baccount_balance_cache\\b(?:\\\\?[\"'`])?";

const BALANCE_CACHE_DML_RE = new RegExp(
  "(?<=^|[\\s\"'`;(\\\\])(?:" +
    `INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO\\s+${TABLE_REF}(?=\\s*\\(|\\s+(?:AS\\s+\\w+\\s*)?(?:VALUES|SELECT|DEFAULT\\s+VALUES)\\b)|` +
    `REPLACE\\s+INTO\\s+${TABLE_REF}(?=\\s*\\(|\\s+(?:AS\\s+\\w+\\s*)?(?:VALUES|SELECT)\\b)|` +
    `UPDATE\\s+${TABLE_REF}(?=\\s+(?:(?:AS\\s+)?\\w+\\s+)?SET\\b)|` +
    `DELETE\\s+FROM\\s+${TABLE_REF}(?=\\s*(?:;|\\\\?["'` +
    "`" +
    `\\\\]|$|\\b(?:WHERE|ORDER|LIMIT|RETURNING)\\b))` +
    ")",
  "gi",
);

const BALANCE_CACHE_WRITE_STMT_RE = new RegExp(
  "(?<=^|[\\s\"'`;(\\\\])(?:INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|UPDATE)\\s+" +
    TABLE_REF +
    "(?:(?!;|(?<!\\bDO\\s+)\\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\\b|\\bfn\\s+)[\\s\\S])*",
  "gi",
);

const INCREMENTAL_SET_RE =
  /\bSET\b[\s\S]*?\bbalance_cents\s*=\s*(?:(?:\\?["'`]?\w+\\?["'`]?\s*\.\s*)?balance_cents)\s*[+-]/i;

const CFG_TEST_ATTR_RE = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/g;

export interface InvariantHit {
  file: string;
  line: number;
  text: string;
  match: string;
  rule: "single-writer" | "no-incremental";
}

export interface ScanResult {
  scannedCount: number;
  hits: InvariantHit[];
}

export function isBalanceCacheExemptPath(relPath: string): boolean {
  const segments = relPath.split("/");
  const file = segments[segments.length - 1] ?? "";
  if (
    segments.slice(0, -1).some((s) => s === "tests" || s === "test_support" || s === "test-support")
  )
    return true;
  return file === "tests.rs";
}

export function maskCfgTestBlocks(source: string): string {
  const codeOnly = maskNonCode(source, false);
  const out = maskNonCode(source, true).split("");
  const n = codeOnly.length;
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== "\n") out[k] = " ";
  };

  for (const m of codeOnly.matchAll(CFG_TEST_ATTR_RE)) {
    let i = (m.index ?? 0) + m[0].length;
    while (i < n) {
      while (i < n && /\s/.test(codeOnly[i] as string)) i++;
      if (codeOnly[i] === "#" && codeOnly[i + 1] === "[") {
        let attrDepth = 0;
        i += 1;
        while (i < n) {
          if (codeOnly[i] === "[") attrDepth++;
          else if (codeOnly[i] === "]") {
            attrDepth--;
            if (attrDepth === 0) {
              i++;
              break;
            }
          }
          i++;
        }
        continue;
      }
      break;
    }
    while (i < n && codeOnly[i] !== "{" && codeOnly[i] !== ";") i++;
    if (i >= n || codeOnly[i] !== "{") continue;
    let depth = 1;
    let j = i + 1;
    while (j < n && depth > 0) {
      if (codeOnly[j] === "{") depth++;
      else if (codeOnly[j] === "}") depth--;
      j++;
    }
    blank(m.index ?? 0, j);
  }

  return out.join("");
}

export function scanBalanceCacheDml(masked: string): Omit<InvariantHit, "file" | "rule">[] {
  const lines = masked.split("\n");
  const hits: Omit<InvariantHit, "file" | "rule">[] = [];
  for (const m of masked.matchAll(BALANCE_CACHE_DML_RE)) {
    const line = lineAt(masked, m.index);
    hits.push({ line, text: (lines[line - 1] ?? "").trim(), match: m[0] });
  }
  return hits;
}

export function scanIncrementalBalanceUpdate(
  masked: string,
): Omit<InvariantHit, "file" | "rule">[] {
  const lines = masked.split("\n");
  const hits: Omit<InvariantHit, "file" | "rule">[] = [];
  for (const m of masked.matchAll(BALANCE_CACHE_WRITE_STMT_RE)) {
    const sub = INCREMENTAL_SET_RE.exec(m[0]);
    if (!sub) continue;
    const offset = (m.index ?? 0) + sub.index;
    const line = lineAt(masked, offset);
    hits.push({ line, text: (lines[line - 1] ?? "").trim(), match: sub[0] });
  }
  return hits;
}

export function scanBalanceCacheInvariants(backendDir: string): ScanResult {
  const allFiles = walkTextFiles(backendDir, "", {
    extensions: RUST_EXTENSIONS,
    skipDirs: new Set(["target", "migrations"]),
  });
  const hits: InvariantHit[] = [];
  let scannedCount = 0;
  for (const f of allFiles) {
    if (isBalanceCacheExemptPath(f.rel)) continue;
    scannedCount++;
    const source = readFileSync(f.abs, "utf8");
    const masked = maskCfgTestBlocks(source);
    if (f.rel !== ALLOWED_BALANCE_CACHE_WRITER) {
      for (const h of scanBalanceCacheDml(masked)) {
        hits.push({ ...h, file: f.rel, rule: "single-writer" });
      }
    }
    for (const h of scanIncrementalBalanceUpdate(masked)) {
      hits.push({ ...h, file: f.rel, rule: "no-incremental" });
    }
  }
  return { scannedCount, hits };
}

function fail(message: string): never {
  console.error(`✗ 余额缓存不变量守门：${message}`);
  process.exit(1);
}

function main(): void {
  const backendDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_BACKEND_DIR;
  if (!existsSync(backendDir)) fail(`backend 目录不存在：${backendDir}`);
  if (!existsSync(join(backendDir, ALLOWED_BALANCE_CACHE_WRITER))) {
    fail(`唯一写入口文件缺失：${ALLOWED_BALANCE_CACHE_WRITER}`);
  }

  const { scannedCount, hits } = scanBalanceCacheInvariants(backendDir);

  if (hits.length > 0) {
    for (const hit of hits) {
      const label =
        hit.rule === "single-writer"
          ? "account_balance_cache 越权写入口"
          : "account_balance_cache 禁止增量更新";
      console.error(`✗ ${label}：${hit.file}:${hit.line}（${hit.match}）\n    ${hit.text}`);
    }
    console.error(`❌ 余额缓存不变量守门失败：${hits.length} 处违规（ADR-0067）`);
    process.exit(1);
  }

  console.log(
    `✓ account_balance_cache 单写入口与禁增量更新守门通过：扫描 ${scannedCount} 个非测试 Rust 文件，` +
      `唯一允许写入口 = ${ALLOWED_BALANCE_CACHE_WRITER}（ADR-0067）`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
