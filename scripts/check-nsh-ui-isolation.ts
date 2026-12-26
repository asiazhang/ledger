#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { maskNonCode, walkTextFiles } from "./gate-primitives.ts";

const DEFAULT_REPO_ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const NSH_UI_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);
const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "回环 HTTP 地址 127.0.0.1:9527", pattern: /127\.0\.0\.1:9527/ },
  { label: "回环 HTTP 地址 localhost:9527", pattern: /localhost:9527/ },
  { label: "内部直连 api_server", pattern: /\bapi_server\b/ },
  { label: "前端 HTTP fetch 调用", pattern: /\bfetch\s*\(/ },
];

export interface IsolationViolation {
  file: string;
  rule: string;
  detail: string;
}

export function scanNshUiIsolation(repoRoot: string): IsolationViolation[] {
  const violations: IsolationViolation[] = [];
  const nshUiDir = join(repoRoot, "apps", "nsh-ui");
  if (!existsSync(nshUiDir)) return violations;

  const nshJsonPath = join(nshUiDir, "nsh.json");
  if (existsSync(nshJsonPath)) {
    const raw = readFileSync(nshJsonPath, "utf8");
    const parsed = JSON.parse(raw) as { capabilities?: { network?: unknown } };
    if (parsed.capabilities && "network" in parsed.capabilities) {
      violations.push({
        file: "apps/nsh-ui/nsh.json",
        rule: "no-network-capability",
        detail: "nsh.json 不得授予 capabilities.network 权限（ADR-0155 / ADR-0147）",
      });
    }
    if (/127\.0\.0\.1|localhost/.test(raw)) {
      violations.push({
        file: "apps/nsh-ui/nsh.json",
        rule: "no-loopback-config",
        detail: "nsh.json 不得配置回环地址（ADR-0155）",
      });
    }
  }

  const nativeCargoPath = join(nshUiDir, "ext", "ledger-native", "Cargo.toml");
  if (existsSync(nativeCargoPath)) {
    const cargo = readFileSync(nativeCargoPath, "utf8");
    if (/^\s*tauri\s*=/m.test(cargo) || /tauri-runtime/.test(cargo)) {
      violations.push({
        file: "apps/nsh-ui/ext/ledger-native/Cargo.toml",
        rule: "no-tauri-dep",
        detail: "ledger-native 不得引入 tauri 或 tauri-runtime 依赖（ADR-0155）",
      });
    }
  }

  const files = walkTextFiles(nshUiDir, "apps/nsh-ui", {
    extensions: NSH_UI_EXTENSIONS,
    skipDirs: new Set(["node_modules", "target", ".nsh", "ext"]),
  });
  for (const f of files) {
    if (f.rel.endsWith(".test.ts") || f.rel.endsWith(".test.tsx")) continue;
    const masked = maskNonCode(readFileSync(f.abs, "utf8"), true);
    for (const { label, pattern } of FORBIDDEN_PATTERNS) {
      if (pattern.test(masked)) {
        violations.push({
          file: f.rel,
          rule: "no-internal-http",
          detail: `禁止 ${label}（桌面 UI 内部统一走 nshm，ADR-0155）`,
        });
      }
    }
  }

  return violations;
}

function main(): void {
  const repoRoot = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_REPO_ROOT;
  const violations = scanNshUiIsolation(repoRoot);
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`✗ ${v.file} [${v.rule}]: ${v.detail}`);
    }
    console.error(`❌ nsh-ui 零内部 HTTP 隔离守门失败：${violations.length} 处违规`);
    process.exit(1);
  }
  console.log("✓ nsh-ui 零内部 HTTP 隔离守门通过（无回环授权、无 tauri 依赖、无内部 HTTP 调用）");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
