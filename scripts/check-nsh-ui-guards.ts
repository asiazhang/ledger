#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { walkTextFiles } from "./gate-primitives.ts";

const DEFAULT_REPO_ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const NSH_UI_EXTENSIONS = new Set([".tsx", ".jsx"]);
const SKIP_DIRS = new Set(["node_modules", "target", ".nsh", "ext"]);

const FIXED_HEIGHT_TOKEN =
  /^(?:h-(?:\d+(?:\.\d+)?|\[[^\]]+\]|px|full)|size-(?:\d+(?:\.\d+)?|\[[^\]]+\]))$/;
const CROSS_AXIS_TOKEN = /^items-(?:center|start|end|baseline|stretch)$/;
const MAIN_AXIS_TOKEN = /^justify-(?:center|start|end|between|around|evenly)$/;

export interface NshUiGuardViolation {
  file: string;
  line: number;
  column: number;
  rule: string;
  detail: string;
}

function tokenizeClassString(value: string): string[] {
  return value
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function collectTokenBranches(expr: ts.Expression): string[][] {
  if (ts.isParenthesizedExpression(expr)) {
    return collectTokenBranches(expr.expression);
  }
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
    return collectTokenBranches(expr.expression);
  }
  if (ts.isStringLiteralLike(expr)) {
    return [tokenizeClassString(expr.text)];
  }
  if (ts.isTemplateExpression(expr)) {
    let branches: string[][] = [tokenizeClassString(expr.head.text)];
    for (const span of expr.templateSpans) {
      const spanBranches = collectTokenBranches(span.expression);
      const literalTokens = tokenizeClassString(span.literal.text);
      const next: string[][] = [];
      for (const base of branches) {
        for (const extra of spanBranches) {
          next.push([...base, ...extra, ...literalTokens]);
        }
      }
      branches = next;
      if (branches.length > 16) {
        branches = branches.slice(0, 16);
      }
    }
    return branches;
  }
  if (ts.isConditionalExpression(expr)) {
    return [...collectTokenBranches(expr.whenTrue), ...collectTokenBranches(expr.whenFalse)];
  }
  if (ts.isBinaryExpression(expr)) {
    if (expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = collectTokenBranches(expr.left);
      const right = collectTokenBranches(expr.right);
      const out: string[][] = [];
      for (const l of left) {
        for (const r of right) {
          out.push([...l, ...r]);
        }
      }
      return out.slice(0, 16);
    }
    if (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return [[], ...collectTokenBranches(expr.right)];
    }
    if (
      expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
    ) {
      return [...collectTokenBranches(expr.left), ...collectTokenBranches(expr.right)];
    }
  }
  return [[]];
}

function extractClassBranches(attr: ts.JsxAttribute): {
  dynamic: boolean;
  branches: string[][];
} {
  if (!attr.initializer) return { dynamic: false, branches: [[]] };
  if (ts.isStringLiteral(attr.initializer)) {
    return { dynamic: false, branches: [tokenizeClassString(attr.initializer.text)] };
  }
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = attr.initializer.expression;
    const isDynamic =
      !ts.isStringLiteralLike(expr) &&
      !ts.isTemplateExpression(expr) &&
      !ts.isConditionalExpression(expr) &&
      !ts.isParenthesizedExpression(expr);
    return {
      dynamic: isDynamic,
      branches: collectTokenBranches(expr),
    };
  }
  return { dynamic: false, branches: [[]] };
}

function collectButtonImports(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt)) continue;
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (stmt.moduleSpecifier.text !== "nsh/base") continue;
    const named = stmt.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    for (const el of named.elements) {
      const imported = el.propertyName?.text ?? el.name.text;
      if (imported === "Button") {
        names.add(el.name.text);
      }
    }
  }
  return names;
}

function isCurrentRouteNameAccess(node: ts.Node): boolean {
  if (!ts.isPropertyAccessExpression(node) || node.name.text !== "name") return false;
  const expr = node.expression;
  return (
    ts.isCallExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === "currentRoute" &&
    expr.arguments.length === 0
  );
}

function isInsideReactiveJsxContext(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isJsxAttribute(cur) && ts.isIdentifier(cur.name)) {
      return !/^on[A-Z]/.test(cur.name.text);
    }
    if (
      ts.isJsxExpression(cur) &&
      cur.parent &&
      (ts.isJsxElement(cur.parent) || ts.isJsxFragment(cur.parent))
    ) {
      return true;
    }
    if (ts.isSourceFile(cur)) return false;
    cur = cur.parent;
  }
  return false;
}

export function scanNshUiSource(relPath: string, content: string): NshUiGuardViolation[] {
  const violations: NshUiGuardViolation[] = [];
  const sourceFile = ts.createSourceFile(
    relPath,
    content,
    ts.ScriptTarget.Latest,
    true,
    relPath.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX,
  );
  const buttonNames = collectButtonImports(sourceFile);

  const visit = (node: ts.Node): void => {
    if (isCurrentRouteNameAccess(node) && isInsideReactiveJsxContext(node)) {
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      );
      violations.push({
        file: relPath,
        line: line + 1,
        column: character + 1,
        rule: "route-name-derived",
        detail:
          "JSX 响应式上下文中禁止直接读取 currentRoute().name（会订阅整对象引用导致仅改 query 时重算/重挂载），请改用 currentRouteName()",
      });
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isIdentifier(node.tagName) ? node.tagName.text : "";
      if (buttonNames.has(tag)) {
        const classAttr = node.attributes.properties.find(
          (prop): prop is ts.JsxAttribute =>
            ts.isJsxAttribute(prop) &&
            ts.isIdentifier(prop.name) &&
            (prop.name.text === "class" || prop.name.text === "className"),
        );
        if (classAttr) {
          const { dynamic, branches } = extractClassBranches(classAttr);
          if (!dynamic) {
            const missingCross = branches.some(
              (tokens) =>
                tokens.some((t) => FIXED_HEIGHT_TOKEN.test(t)) &&
                !tokens.some((t) => CROSS_AXIS_TOKEN.test(t)),
            );
            const missingMain = branches.some(
              (tokens) =>
                tokens.some((t) => FIXED_HEIGHT_TOKEN.test(t)) &&
                !tokens.some((t) => MAIN_AXIS_TOKEN.test(t)),
            );
            if (missingCross || missingMain) {
              const missing: string[] = [];
              if (missingCross) missing.push("items-center");
              if (missingMain) missing.push("justify-center");
              const { line, character } = sourceFile.getLineAndCharacterOfPosition(
                node.getStart(sourceFile),
              );
              violations.push({
                file: relPath,
                line: line + 1,
                column: character + 1,
                rule: "button-alignment",
                detail: `固定高度的 <${tag}> 缺少显式对齐类名（${missing.join(" / ")}），GTK4 下文字会贴左上角`,
              });
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

export function scanNshUiGuards(repoRoot: string): NshUiGuardViolation[] {
  const nshUiDir = join(repoRoot, "apps", "nsh-ui");
  if (!existsSync(nshUiDir)) return [];
  const files = walkTextFiles(nshUiDir, "apps/nsh-ui", {
    extensions: NSH_UI_EXTENSIONS,
    skipDirs: SKIP_DIRS,
  });
  const violations: NshUiGuardViolation[] = [];
  for (const f of files) {
    if (f.rel.endsWith(".test.tsx") || f.rel.endsWith(".test.jsx")) continue;
    violations.push(...scanNshUiSource(f.rel, readFileSync(f.abs, "utf8")));
  }
  return violations;
}

function main(): void {
  const repoRoot = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_REPO_ROOT;
  const violations = scanNshUiGuards(repoRoot);
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`✗ ${v.file}:${v.line}:${v.column} [${v.rule}]: ${v.detail}`);
    }
    console.error(`❌ NSH UI 守门失败：${violations.length} 处违规`);
    process.exit(1);
  }
  console.log(
    "✓ NSH UI 守门通过（固定高度 <Button> 显式对齐 & 禁用 JSX 直读 currentRoute().name）",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
