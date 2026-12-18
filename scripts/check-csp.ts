#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ROOT = join(fileURLToPath(import.meta.url), "..", "..");

const CONF_REL = "src-tauri/tauri.conf.json";
const SELF_REL = "scripts/check-csp.ts";
const WRAPPER_TEST_REL = "scripts/check-csp.test.ts";

const ALLOWED_DIRECTIVES = new Set([
  "default-src",
  "script-src",
  "style-src",
  "img-src",
  "connect-src",
  "object-src",
  "base-uri",
  "form-action",
  "frame-src",
]);

const IPC_CONNECT_TOKENS = new Set(["ipc:", "http://ipc.localhost", "https://ipc.localhost"]);

const DEV_CONNECT_ADDITIONS = new Set([
  "ws://localhost:*",
  "http://localhost:*",
  "ws://127.0.0.1:*",
  "http://127.0.0.1:*",
]);

function fail(message: string): never {
  console.error(`✗ WebView CSP 守门：${message}`);
  process.exit(1);
}

export interface ParsedPolicy {
  directives: Map<string, string[]>;
  duplicates: string[];
}

export function parsePolicy(policy: string): ParsedPolicy {
  const directives = new Map<string, string[]>();
  const duplicates: string[] = [];
  for (const chunk of policy.split(";")) {
    const trimmed = chunk.trim();
    if (trimmed === "") continue;
    const tokens = trimmed.split(/\s+/);
    const name = tokens[0] ?? "";
    if (directives.has(name)) duplicates.push(name);
    directives.set(name, tokens.slice(1));
  }
  return { directives, duplicates };
}

function sameTokens(a: readonly string[], b: readonly string[]): boolean {
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.length === sortedB.length && sortedA.every((t, i) => t === sortedB[i]);
}

function inspectDirectiveTokens(
  label: string,
  isDev: boolean,
  directives: Map<string, string[]>,
  problems: string[],
): void {
  for (const [name, tokens] of directives) {
    if (!ALLOWED_DIRECTIVES.has(name)) {
      problems.push(
        `✗ ${label}出现未登记指令「${name}」——新指令须先登记 ADR-0148 并扩展本守门闭集，不得在策略文件里静默新增`,
      );
    }
    for (const token of tokens) {
      if (token === "'unsafe-eval'") {
        problems.push(
          `✗ ${label}的 ${name} 含 'unsafe-eval'——生产前端无 eval 独立需求（ADR-0148 实测），禁止放行`,
        );
      }
      if (token === "*") {
        problems.push(`✗ ${label}的 ${name} 含通配 *——任意源放行使策略基线失效（ADR-0148）`);
      }
      if (
        (token.startsWith("http://") || token.startsWith("https://")) &&
        !IPC_CONNECT_TOKENS.has(token) &&
        !(isDev && DEV_CONNECT_ADDITIONS.has(token))
      ) {
        problems.push(
          `✗ ${label}的 ${name} 放行远程源「${token}」——本地打包应用零远程内容（ADR-0148），Tauri IPC 的 ipc.localhost 除外`,
        );
      }
    }
  }
}

function expectExact(
  label: string,
  directives: Map<string, string[]>,
  name: string,
  expected: readonly string[],
  why: string,
  problems: string[],
): void {
  const actual = directives.get(name);
  if (actual === undefined) {
    problems.push(`✗ ${label}缺指令 ${name}——${why}（ADR-0148）`);
    return;
  }
  if (!sameTokens(actual, expected)) {
    problems.push(
      `✗ ${label}的 ${name} 应为「${expected.join(" ")}」实际「${actual.join(" ")}」——${why}（ADR-0148）`,
    );
  }
}

function expectSubset(
  label: string,
  directives: Map<string, string[]>,
  name: string,
  allowed: ReadonlySet<string>,
  required: readonly string[],
  why: string,
  problems: string[],
): void {
  const actual = directives.get(name);
  if (actual === undefined) {
    problems.push(`✗ ${label}缺指令 ${name}——${why}（ADR-0148）`);
    return;
  }
  for (const requiredToken of required) {
    if (!actual.includes(requiredToken)) {
      problems.push(`✗ ${label}的 ${name} 缺必备源「${requiredToken}」——${why}（ADR-0148）`);
    }
  }
  for (const token of actual) {
    if (!allowed.has(token)) {
      problems.push(
        `✗ ${label}的 ${name} 含未登记源「${token}」——逐项放行须在 ADR-0148 登记理由后扩展本守门`,
      );
    }
  }
}

export function inspectCsp(security: unknown): string[] {
  const problems: string[] = [];
  if (typeof security !== "object" || security === null) {
    return ["✗ app.security 缺失或形态非法——CSP 须配置在 app.security 并受本守门（ADR-0148）"];
  }
  const record = security as Record<string, unknown>;
  const csp = record.csp;
  const devCsp = record.devCsp;

  if (typeof csp !== "string" || csp.trim() === "") {
    problems.push(
      "✗ 生产 csp 为空或缺失（null/未配置形态同样失败）——WebView 无内容安全策略等于 XSS 直达 Tauri IPC 全量权限，须按 ADR-0148 设限制性生产策略",
    );
    return problems;
  }
  const { directives: prod, duplicates: prodDuplicates } = parsePolicy(csp);
  for (const name of prodDuplicates) {
    problems.push(
      `✗ 生产策略指令「${name}」重复声明——浏览器对重复指令取首个生效、守门取末个，重复声明可绕过闭集（ADR-0148）`,
    );
  }
  inspectDirectiveTokens("生产策略", false, prod, problems);
  expectExact("生产策略", prod, "default-src", ["'self'"], "基线收口", problems);
  expectExact(
    "生产策略",
    prod,
    "script-src",
    ["'self'"],
    "脚本零内联零 eval 是纵深防御的承重指令",
    problems,
  );
  expectSubset(
    "生产策略",
    prod,
    "style-src",
    new Set(["'self'", "'unsafe-inline'"]),
    ["'self'", "'unsafe-inline'"],
    "Naive UI css-render 运行时注入 <style> 元素，实测无 'unsafe-inline' 时 58 处内联样式被拦（ADR-0148）",
    problems,
  );
  expectExact(
    "生产策略",
    prod,
    "img-src",
    ["'self'", "data:"],
    "data: 为库内 1x1 透明占位 gif 的实测必需源（ADR-0148），缺之即重现拦截、超出即未登记放行",
    problems,
  );
  expectExact(
    "生产策略",
    prod,
    "connect-src",
    ["'self'", "ipc:", "http://ipc.localhost", "https://ipc.localhost"],
    "Tauri IPC 在 macOS/Linux 走 ipc: 方案、Windows 走 http://ipc.localhost，缺任一都会静默降级或断连",
    problems,
  );
  expectExact("生产策略", prod, "object-src", ["'none'"], "插件对象全禁", problems);
  expectExact("生产策略", prod, "base-uri", ["'self'"], "基址改写全禁于自源外", problems);
  expectExact("生产策略", prod, "form-action", ["'self'"], "表单提交不外发", problems);
  expectExact("生产策略", prod, "frame-src", ["'none'"], "应用不嵌任何框架", problems);

  if (typeof devCsp !== "string" || devCsp.trim() === "") {
    problems.push(
      "✗ devCsp 缺失——dev/prod 须显式分离（Tauri 惯例的双键），dev 放宽不得回流污染生产策略（ADR-0148）",
    );
    return problems;
  }
  const { directives: dev, duplicates: devDuplicates } = parsePolicy(devCsp);
  for (const name of devDuplicates) {
    problems.push(
      `✗ dev 策略指令「${name}」重复声明——浏览器取首个、守门取末个，重复声明可绕过闭集（ADR-0148）`,
    );
  }
  inspectDirectiveTokens("dev 策略", true, dev, problems);
  for (const [name, prodTokens] of prod) {
    if (name === "connect-src") continue;
    const devTokens = dev.get(name);
    if (devTokens === undefined || !sameTokens(devTokens, prodTokens)) {
      problems.push(
        `✗ dev 策略的 ${name} 与生产策略漂移（dev「${(devTokens ?? []).join(" ")}」≠ 生产「${prodTokens.join(" ")}」）——dev 仅许在 connect-src 放行本地开发源，其余指令须与生产全等（ADR-0148）`,
      );
    }
  }
  for (const name of dev.keys()) {
    if (name !== "connect-src" && !prod.has(name)) {
      problems.push(`✗ dev 策略新增生产不存在的指令「${name}」——dev/prod 指令面须同构（ADR-0148）`);
    }
  }
  const devConnect = dev.get("connect-src") ?? [];
  const prodConnect = prod.get("connect-src") ?? [];
  for (const token of prodConnect) {
    if (!devConnect.includes(token)) {
      problems.push(
        `✗ dev 策略的 connect-src 缺生产必备源「${token}」——dev 亦须能走 Tauri IPC（ADR-0148）`,
      );
    }
  }
  for (const token of devConnect) {
    if (!prodConnect.includes(token) && !DEV_CONNECT_ADDITIONS.has(token)) {
      problems.push(
        `✗ dev 策略的 connect-src 新增未登记源「${token}」——仅许本地回环的 ws/http 开发源（Vite HMR 与 dev server，ADR-0148）`,
      );
    }
  }
  return problems;
}

function main(): void {
  const root = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_ROOT;
  if (!existsSync(root)) fail(`扫描根不存在：${root}`);
  for (const rel of [SELF_REL, WRAPPER_TEST_REL]) {
    if (!existsSync(join(root, rel))) {
      fail(`守门本体漂移：${rel} 不存在——守门或其包装测试被改名/搬迁，请同步本守门登记`);
    }
  }
  const confPath = join(root, CONF_REL);
  if (!existsSync(confPath)) fail(`配置文件不存在：${CONF_REL}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(confPath, "utf8")) as unknown;
  } catch (error) {
    fail(`配置文件不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  const appBlock =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>).app
      : undefined;
  const securityBlock =
    typeof appBlock === "object" && appBlock !== null
      ? (appBlock as Record<string, unknown>).security
      : undefined;
  const problems = inspectCsp(securityBlock);
  if (problems.length > 0) {
    console.error(`✗ WebView CSP 守门：${problems.length} 处问题\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log(
    "✓ WebView CSP 守门通过：生产策略限制性基线成立（ADR-0148），dev 策略仅在 connect-src 放行本地开发源",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
