#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { walkTextFiles } from "./gate-primitives.ts";

const DEFAULT_REPO_ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const LOCALE_EXTENSIONS = new Set([".json"]);
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);
const SKIP_DIRS = new Set(["node_modules", "target", ".nsh", "ext"]);
const CJK_RE = /[\u4e00-\u9fff]/;

export interface UiCopyRule {
  readonly id: string;
  readonly pattern: RegExp;
  readonly description: string;
  readonly zhOnly?: boolean;
}

export const UI_COPY_RULES: readonly UiCopyRule[] = [
  {
    id: "adr-ref",
    pattern: /(?<![A-Za-z])ADR(?:-\d+)?(?![A-Za-z])/i,
    description: "UI 文案不得包含内部 ADR 引用",
  },
  {
    id: "tracker-ref",
    pattern: /(?<![A-Za-z])(?:issue|spec|PR)\s*#\d+/i,
    description: "UI 文案不得包含内部 issue / spec / PR 编号",
  },
  {
    id: "internal-jargon-ipc",
    pattern: /(?<![A-Za-z])IPC(?![A-Za-z])/i,
    description: "UI 文案不得暴露内部 IPC 术语",
  },
  {
    id: "internal-jargon-fail-closed",
    pattern: /fail\s+closed/i,
    description: "UI 文案不得使用 fail closed 内部工程术语",
  },
  {
    id: "internal-jargon-mvp",
    pattern: /MVP\s*未实现|not\s+implemented\s+in\s+MVP/i,
    description: "UI 文案不得暴露内部 MVP 阶段标注",
  },
  {
    id: "zh-schema-jargon",
    pattern: /(?<![A-Za-z])schema(?![A-Za-z])/i,
    description: "中文 UI 文案请使用「数据结构版本」而非英文 schema",
    zhOnly: true,
  },
];

export interface UiCopyViolation {
  file: string;
  location: string;
  rule: string;
  match: string;
  detail: string;
}

function isTestFile(relPath: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relPath) || relPath.includes("__tests__/");
}

function checkText(
  file: string,
  location: string,
  text: string,
  isZhLocale: boolean,
): UiCopyViolation[] {
  const violations: UiCopyViolation[] = [];
  const checkZh = isZhLocale || CJK_RE.test(text);
  for (const rule of UI_COPY_RULES) {
    if (rule.zhOnly && !checkZh) continue;
    const hit = rule.pattern.exec(text);
    if (!hit) continue;
    violations.push({
      file,
      location,
      rule: rule.id,
      match: hit[0],
      detail: `${rule.description}（命中「${hit[0]}」）`,
    });
  }
  return violations;
}

function collectJsonStrings(value: unknown, path: string, out: Array<[string, string]>): void {
  if (typeof value === "string") {
    out.push([path, value]);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectJsonStrings(item, `${path}[${index}]`, out));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      collectJsonStrings(nested, path ? `${path}.${key}` : key, out);
    }
  }
}

const PLACEHOLDER_RE = /\{[A-Za-z_][A-Za-z0-9_]*\}/g;

export function scanLocaleJson(relPath: string, content: string): UiCopyViolation[] {
  const parsed: unknown = JSON.parse(content);
  const strings: Array<[string, string]> = [];
  collectJsonStrings(parsed, "", strings);
  const isZhLocale = relPath.includes("/locales/zh-CN/") || relPath.startsWith("locales/zh-CN/");
  const violations: UiCopyViolation[] = [];
  for (const [keyPath, text] of strings) {
    violations.push(...checkText(relPath, keyPath, text.replace(PLACEHOLDER_RE, ""), isZhLocale));
  }
  return violations;
}

function isModuleSpecifierLiteral(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isImportDeclaration(parent) && parent.moduleSpecifier === node) return true;
  if (ts.isExportDeclaration(parent) && parent.moduleSpecifier === node) return true;
  if (ts.isExternalModuleReference(parent) && parent.expression === node) return true;
  if (ts.isImportTypeNode(parent)) return true;
  return false;
}

function scriptKindFor(relPath: string): ts.ScriptKind {
  if (relPath.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (relPath.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (relPath.endsWith(".js")) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function scanUiSource(relPath: string, content: string): UiCopyViolation[] {
  const sourceFile = ts.createSourceFile(
    relPath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(relPath),
  );
  const violations: UiCopyViolation[] = [];

  const checkNode = (node: ts.Node, text: string): void => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    violations.push(...checkText(relPath, `${line + 1}:${character + 1}`, trimmed, false));
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      checkNode(node, node.text);
      return;
    }
    if (ts.isStringLiteralLike(node)) {
      if (!isModuleSpecifierLiteral(node)) {
        checkNode(node, node.text);
      }
      return;
    }
    if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      checkNode(node, node.text);
      return;
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

export function scanUiCopy(repoRoot: string): UiCopyViolation[] {
  const localesDir = join(repoRoot, "apps", "nsh-ui", "src", "locales");
  const srcDir = join(repoRoot, "apps", "nsh-ui", "src");
  const violations: UiCopyViolation[] = [];

  if (existsSync(localesDir)) {
    const localeFiles = walkTextFiles(localesDir, "apps/nsh-ui/src/locales", {
      extensions: LOCALE_EXTENSIONS,
      skipDirs: SKIP_DIRS,
    });
    for (const f of localeFiles) {
      violations.push(...scanLocaleJson(f.rel, readFileSync(f.abs, "utf8")));
    }
  }

  if (existsSync(srcDir)) {
    const srcFiles = walkTextFiles(srcDir, "apps/nsh-ui/src", {
      extensions: SOURCE_EXTENSIONS,
      skipDirs: SKIP_DIRS,
    });
    for (const f of srcFiles) {
      if (isTestFile(f.rel)) continue;
      violations.push(...scanUiSource(f.rel, readFileSync(f.abs, "utf8")));
    }
  }

  return violations;
}

function main(): void {
  const repoRoot = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_REPO_ROOT;
  const violations = scanUiCopy(repoRoot);
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`✗ ${v.file} (${v.location}) [${v.rule}]: ${v.detail}`);
    }
    console.error(`❌ UI 文案守门失败：${violations.length} 处违规`);
    process.exit(1);
  }
  console.log("✓ UI 文案守门通过（无 ADR / issue 编号 / 内部工程术语残留）");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
