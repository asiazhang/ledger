#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSync, visitorKeys } from "oxc-parser";
import { walkTextFiles } from "./gate-primitives.ts";

interface AstNode {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

function isAstNode(value: unknown): value is AstNode {
  return value !== null && typeof value === "object" && typeof (value as AstNode).type === "string";
}

function forEachChild(node: AstNode, cb: (child: AstNode) => void): void {
  const keys = visitorKeys[node.type];
  if (!keys) return;
  for (const key of keys) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isAstNode(item)) cb(item);
      }
    } else if (isAstNode(value)) {
      cb(value);
    }
  }
}

function buildParentMap(root: AstNode): WeakMap<AstNode, AstNode> {
  const parentMap = new WeakMap<AstNode, AstNode>();
  const walk = (node: AstNode): void => {
    forEachChild(node, (child) => {
      parentMap.set(child, node);
      walk(child);
    });
  };
  walk(root);
  return parentMap;
}

function computeLineStarts(content: string): number[] {
  const starts = [0];
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function getLineAndColumn(
  lineStarts: number[],
  offset: number,
): { line: number; character: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const line = Math.max(0, hi);
  return { line, character: offset - lineStarts[line] };
}

function asNode(value: unknown): AstNode | null {
  return isAstNode(value) ? value : null;
}

function asNodeArray(value: unknown): AstNode[] {
  return Array.isArray(value) ? value.filter(isAstNode) : [];
}

function isIdentifier(node: AstNode | null): node is AstNode & { name: string } {
  return node !== null && node.type === "Identifier" && typeof node.name === "string";
}

function isJsxIdentifier(node: AstNode | null): node is AstNode & { name: string } {
  return node !== null && node.type === "JSXIdentifier" && typeof node.name === "string";
}

function isJsxAttribute(node: AstNode | null): boolean {
  return node !== null && node.type === "JSXAttribute";
}

function isJsxExpressionContainer(node: AstNode | null): boolean {
  return node !== null && node.type === "JSXExpressionContainer";
}

function getJsxExpression(container: AstNode): AstNode | null {
  const expr = asNode(container.expression);
  if (!expr || expr.type === "JSXEmptyExpression") return null;
  return expr;
}

function isFunctionLike(node: AstNode | null): boolean {
  return (
    node !== null &&
    (node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "FunctionDeclaration")
  );
}

function isStringLiteral(node: AstNode | null): node is AstNode & { value: string } {
  return node !== null && node.type === "Literal" && typeof node.value === "string";
}

function isNumericLiteral(node: AstNode | null): node is AstNode & { value: number } {
  return node !== null && node.type === "Literal" && typeof node.value === "number";
}

function templateElementText(node: AstNode): string {
  const value = node.value as { cooked?: string | null; raw?: string } | undefined;
  return value?.cooked ?? value?.raw ?? "";
}

function getStringLiteralLikeValue(node: AstNode | null): string | null {
  if (!node) return null;
  if (isStringLiteral(node)) return node.value;
  if (node.type === "TemplateLiteral") {
    const expressions = asNodeArray(node.expressions);
    const quasis = asNodeArray(node.quasis);
    if (expressions.length === 0 && quasis.length === 1) {
      return templateElementText(quasis[0]);
    }
  }
  return null;
}

function getMemberPropertyName(node: AstNode): string | null {
  if (node.type !== "MemberExpression" || node.computed) return null;
  const prop = asNode(node.property);
  return isIdentifier(prop) ? prop.name : null;
}

function getJsxAttrName(attr: AstNode): string | null {
  const name = asNode(attr.name);
  return isJsxIdentifier(name) ? name.name : null;
}

function getJsxOpeningTagName(opening: AstNode): string {
  const name = asNode(opening.name);
  return isJsxIdentifier(name) ? name.name : "";
}

function getJsxAttributes(opening: AstNode): AstNode[] {
  return asNodeArray(opening.attributes);
}

function getImportedName(spec: AstNode): string | null {
  const imported = asNode(spec.imported);
  if (isIdentifier(imported)) return imported.name;
  if (isStringLiteral(imported)) return imported.value;
  return null;
}

function getPropertyKeyName(prop: AstNode): string | null {
  const key = asNode(prop.key);
  if (!prop.computed && isIdentifier(key)) return key.name;
  if (isStringLiteral(key)) return key.value;
  return null;
}

const DEFAULT_REPO_ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const NSH_UI_EXTENSIONS = new Set([".tsx", ".jsx"]);
const SKIP_DIRS = new Set(["node_modules", "target", ".nsh", "ext"]);

const FIXED_HEIGHT_TOKEN =
  /^(?:h-(?:\d+(?:\.\d+)?|\[[^\]]+\]|px|full)|size-(?:\d+(?:\.\d+)?|\[[^\]]+\]))$/;
const CROSS_AXIS_TOKEN = /^items-(?:center|start|end|baseline|stretch)$/;
const MAIN_AXIS_TOKEN = /^justify-(?:center|start|end|between|around|evenly)$/;
const FIXED_WIDTH_PX_TOKEN = /^w-\[\d+(?:\.\d+)?px\]$/;
const MIN_WIDTH_PX_TOKEN = /^min-w-\[(\d+(?:\.\d+)?)px\]$/;
const MOBILE_CONTENT_MAX_WIDTH_PX = 336;
const TABLET_PORTRAIT_CONTENT_MAX_WIDTH_PX = 568;
const NARROW_TIER_HELPERS = new Set(["isPhoneTier", "isMobileTier"]);
const TOUCH_UI_HELPERS = new Set(["isTouchUi", "isPhoneTier", "isMobileTier"]);
const WIDE_TIER_HELPERS = new Set(["isTabletPortraitTier", "showShortcutHints"]);
const DESKTOP_WIDE_TIER_HELPERS = new Set(["showShortcutHints"]);
const SUB_48_HEIGHT_TOKEN = /^(?:min-)?h-(?:[6-9]|1[01])$/;
const PRIMARY_ACTION_BG_TOKENS = new Set(["bg-primary", "bg-destructive", "bg-warning"]);
const TRANSPARENT_DIALOG_WRAPPERS = new Set(["If", "Show", "Fragment"]);
const DESKTOP_ONLY_WIDTH_EXEMPT_FILES = new Set([
  "app/shell/WindowCloseModal.tsx",
  "app/shell/ActiveAgentBookSwitchModal.tsx",
  "app/views/ai/AiComposer.tsx",
]);
const DESKTOP_ONLY_TOUCH_EXEMPT_FILES = new Set([
  ...DESKTOP_ONLY_WIDTH_EXEMPT_FILES,
  "app/views/ai/AiWorkbenchView.tsx",
]);
const DISALLOWED_ROW_HEIGHTS = new Set([34, 38]);
const REQUIRED_HEADER_HEIGHT = 32;
const PLACEHOLDER_TEXT_TOKEN = /^placeholder:text-/;
const RENDER_CELL_ARRAY_METHODS = new Set([
  "filter",
  "sort",
  "map",
  "slice",
  "reduce",
  "reduceRight",
  "flatMap",
  "find",
  "findIndex",
  "localeCompare",
]);
const RENDER_CELL_EXPENSIVE_HELPERS = new Set([
  "matchLabel",
  "filterHoldings",
  "sortHoldings",
  "filterAccountBalances",
]);
const RENDER_CELL_DIRECT_METHODS = new Set([
  "filter",
  "sort",
  "find",
  "findIndex",
  "localeCompare",
]);

function isAsyncFunction(node: AstNode): boolean {
  return Boolean(node.async);
}

function isEventHandlerJsxAttr(node: AstNode): boolean {
  if (!isJsxAttribute(node)) return false;
  const name = getJsxAttrName(node);
  return name !== null && /^on[A-Z]/.test(name);
}

function isZeroArgFunctionLike(node: AstNode): boolean {
  return (
    isFunctionLike(node) &&
    asNodeArray(node.params).length === 0 &&
    asNode(node.body) !== null &&
    !isAsyncFunction(node)
  );
}

function collectLocalZeroArgFunctions(scopeNode: AstNode): Map<string, AstNode> {
  const map = new Map<string, AstNode>();
  const body = asNode(scopeNode.body);
  if (!body || body.type !== "BlockStatement") return map;
  for (const stmt of asNodeArray(body.body)) {
    if (stmt.type === "FunctionDeclaration") {
      const id = asNode(stmt.id);
      if (isIdentifier(id) && isZeroArgFunctionLike(stmt)) {
        map.set(id.name, stmt);
      }
      continue;
    }
    if (stmt.type !== "VariableDeclaration") continue;
    for (const decl of asNodeArray(stmt.declarations)) {
      const id = asNode(decl.id);
      const rawInit = asNode(decl.init);
      if (!isIdentifier(id) || !rawInit) continue;
      const init = unwrapParens(rawInit);
      if (isZeroArgFunctionLike(init)) {
        map.set(id.name, init);
      }
    }
  }
  return map;
}

function hasExpensiveDerivation(
  fnBody: AstNode,
  localFns: Set<string>,
  calledLocal: Set<string>,
): boolean {
  let found = false;
  const walk = (node: AstNode): void => {
    if (found) return;
    if (node.type === "Property" && getPropertyKeyName(node) === "renderCell" && !node.computed) {
      return;
    }
    if (node.type === "CallExpression") {
      const rawCallee = asNode(node.callee);
      if (rawCallee) {
        const callee = unwrapParens(rawCallee);
        const memberName = getMemberPropertyName(callee);
        if (memberName !== null && RENDER_CELL_ARRAY_METHODS.has(memberName)) {
          found = true;
          return;
        }
        if (isIdentifier(callee)) {
          if (RENDER_CELL_EXPENSIVE_HELPERS.has(callee.name)) {
            found = true;
            return;
          }
          if (localFns.has(callee.name)) {
            calledLocal.add(callee.name);
          }
        }
      }
    }
    forEachChild(node, walk);
  };
  walk(fnBody);
  return found;
}

function computeUncachedDerivedFunctions(localFns: Map<string, AstNode>): Set<string> {
  const names = new Set(localFns.keys());
  const expensive = new Set<string>();
  const deps = new Map<string, Set<string>>();
  for (const [name, fn] of localFns) {
    const calledLocal = new Set<string>();
    const body = asNode(fn.body);
    if (body && hasExpensiveDerivation(body, names, calledLocal)) {
      expensive.add(name);
    }
    deps.set(name, calledLocal);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, called] of deps) {
      if (expensive.has(name)) continue;
      for (const target of called) {
        if (expensive.has(target)) {
          expensive.add(name);
          changed = true;
          break;
        }
      }
    }
  }
  return expensive;
}

function collectRenderCellUncachedViolations(
  relPath: string,
  program: AstNode,
  lineStarts: number[],
): NshUiGuardViolation[] {
  const violations: NshUiGuardViolation[] = [];
  const reported = new Set<string>();
  const report = (node: AstNode, detail: string): void => {
    const { line, character } = getLineAndColumn(lineStarts, node.start);
    const key = `${line}:${character}:${detail}`;
    if (reported.has(key)) return;
    reported.add(key);
    violations.push({
      file: relPath,
      line: line + 1,
      column: character + 1,
      rule: "render-cell-uncached-derivation",
      detail,
    });
  };

  const checkRenderCellBody = (
    renderFn: AstNode,
    uncachedDerived: Set<string>,
    isComponentScope: boolean,
  ): void => {
    const walk = (node: AstNode): void => {
      if (isEventHandlerJsxAttr(node)) {
        return;
      }
      if (node.type === "CallExpression") {
        const rawCallee = asNode(node.callee);
        if (rawCallee) {
          const callee = unwrapParens(rawCallee);
          if (isComponentScope && isIdentifier(callee) && uncachedDerived.has(callee.name)) {
            report(
              node,
              `renderCell 内调用未缓存派生函数 ${callee.name}()，请改为 computed(() => ...)（或预建 Map），避免逐单元格重复过滤/排序/切片`,
            );
            return;
          }
          const memberName = getMemberPropertyName(callee);
          if (memberName !== null && RENDER_CELL_DIRECT_METHODS.has(memberName)) {
            report(
              node,
              `renderCell 内直接调用 .${memberName}()，请将派生结果提取为 computed(() => ...) 或预建 Map`,
            );
            return;
          }
          if (isIdentifier(callee) && RENDER_CELL_EXPENSIVE_HELPERS.has(callee.name)) {
            report(
              node,
              `renderCell 内直接调用 ${callee.name}()，请将过滤/排序结果提取为 computed(() => ...)`,
            );
            return;
          }
        }
      }
      forEachChild(node, walk);
    };
    walk(renderFn);
  };

  const checkScope = (scopeNode: AstNode): void => {
    const localFns = collectLocalZeroArgFunctions(scopeNode);
    const uncachedDerived = computeUncachedDerivedFunctions(localFns);
    const visit = (node: AstNode): void => {
      if (node !== scopeNode && node.type === "FunctionDeclaration") {
        return;
      }
      if (node.type === "Property" && !node.computed && getPropertyKeyName(node) === "renderCell") {
        const rawValue = asNode(node.value);
        if (rawValue) {
          const init = unwrapParens(rawValue);
          if (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression") {
            const initBody = asNode(init.body);
            if (initBody) {
              checkRenderCellBody(initBody, uncachedDerived, true);
              return;
            }
          }
        }
      }
      forEachChild(node, visit);
    };
    const scopeBody = asNode(scopeNode.body);
    if (scopeBody) {
      visit(scopeBody);
    }
  };

  const walkScopes = (node: AstNode): void => {
    if (isFunctionLike(node)) {
      const body = asNode(node.body);
      if (body && body.type === "BlockStatement") {
        checkScope(node);
      }
    }
    forEachChild(node, walkScopes);
  };
  walkScopes(program);
  return violations;
}

function collectStringConsts(program: AstNode): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (node: AstNode): void => {
    if (node.type === "VariableDeclarator") {
      const id = asNode(node.id);
      const rawInit = asNode(node.init);
      if (isIdentifier(id) && rawInit) {
        const strVal = getStringLiteralLikeValue(unwrapParens(rawInit));
        if (strVal !== null) {
          map.set(id.name, strVal);
        }
      }
    }
    forEachChild(node, walk);
  };
  walk(program);
  return map;
}

function resolveClassTextForCheck(attr: AstNode, stringConsts: Map<string, string>): string[] {
  const value = asNode(attr.value);
  if (!value) return [];
  if (isStringLiteral(value)) return [value.value];
  if (isJsxExpressionContainer(value)) {
    const rawExpr = getJsxExpression(value);
    if (!rawExpr) return [];
    const expr = unwrapParens(rawExpr);
    if (isIdentifier(expr)) {
      const resolved = stringConsts.get(expr.name);
      return resolved !== undefined ? [resolved] : [];
    }
    return collectTokenBranches(expr).map((tokens) => tokens.join(" "));
  }
  return [];
}

function hasPlaceholderColorStyle(attrs: AstNode[]): boolean {
  for (const prop of attrs) {
    if (!isJsxAttribute(prop) || getJsxAttrName(prop) !== "style") continue;
    const value = asNode(prop.value);
    if (!value || !isJsxExpressionContainer(value)) continue;
    const rawExpr = getJsxExpression(value);
    if (!rawExpr) continue;
    const expr = unwrapParens(rawExpr);
    if (expr.type !== "ObjectExpression") continue;
    for (const p of asNodeArray(expr.properties)) {
      if (p.type === "Property" && getPropertyKeyName(p) === "placeholderColor") {
        return true;
      }
    }
  }
  return false;
}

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

function collectTokenBranches(expr: AstNode): string[][] {
  if (expr.type === "ParenthesizedExpression") {
    const inner = asNode(expr.expression);
    return inner ? collectTokenBranches(inner) : [[]];
  }
  if (expr.type === "TSAsExpression" || expr.type === "TSSatisfiesExpression") {
    const inner = asNode(expr.expression);
    return inner ? collectTokenBranches(inner) : [[]];
  }
  const strVal = getStringLiteralLikeValue(expr);
  if (strVal !== null) {
    return [tokenizeClassString(strVal)];
  }
  if (expr.type === "TemplateLiteral") {
    const quasis = asNodeArray(expr.quasis);
    const expressions = asNodeArray(expr.expressions);
    let branches: string[][] = [
      tokenizeClassString(quasis[0] ? templateElementText(quasis[0]) : ""),
    ];
    for (let i = 0; i < expressions.length; i += 1) {
      const spanBranches = collectTokenBranches(expressions[i]);
      const literalTokens = tokenizeClassString(
        quasis[i + 1] ? templateElementText(quasis[i + 1]) : "",
      );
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
  if (expr.type === "ConditionalExpression") {
    const consequent = asNode(expr.consequent);
    const alternate = asNode(expr.alternate);
    return [
      ...(consequent ? collectTokenBranches(consequent) : [[]]),
      ...(alternate ? collectTokenBranches(alternate) : [[]]),
    ];
  }
  if (expr.type === "BinaryExpression" && expr.operator === "+") {
    const leftNode = asNode(expr.left);
    const rightNode = asNode(expr.right);
    const left = leftNode ? collectTokenBranches(leftNode) : [[]];
    const right = rightNode ? collectTokenBranches(rightNode) : [[]];
    const out: string[][] = [];
    for (const l of left) {
      for (const r of right) {
        out.push([...l, ...r]);
      }
    }
    return out.slice(0, 16);
  }
  if (expr.type === "LogicalExpression") {
    const leftNode = asNode(expr.left);
    const rightNode = asNode(expr.right);
    if (expr.operator === "&&") {
      return [[], ...(rightNode ? collectTokenBranches(rightNode) : [[]])];
    }
    if (expr.operator === "||" || expr.operator === "??") {
      return [
        ...(leftNode ? collectTokenBranches(leftNode) : [[]]),
        ...(rightNode ? collectTokenBranches(rightNode) : [[]]),
      ];
    }
  }
  return [[]];
}

function extractClassBranches(attr: AstNode): {
  dynamic: boolean;
  branches: string[][];
} {
  const value = asNode(attr.value);
  if (!value) return { dynamic: false, branches: [[]] };
  if (isStringLiteral(value)) {
    return { dynamic: false, branches: [tokenizeClassString(value.value)] };
  }
  if (isJsxExpressionContainer(value)) {
    const expr = getJsxExpression(value);
    if (expr) {
      const isDynamic =
        getStringLiteralLikeValue(expr) === null &&
        expr.type !== "TemplateLiteral" &&
        expr.type !== "ConditionalExpression" &&
        expr.type !== "ParenthesizedExpression";
      return {
        dynamic: isDynamic,
        branches: collectTokenBranches(expr),
      };
    }
  }
  return { dynamic: false, branches: [[]] };
}

function collectButtonImports(program: AstNode): Set<string> {
  const names = new Set<string>();
  for (const stmt of asNodeArray(program.body)) {
    if (stmt.type !== "ImportDeclaration") continue;
    const source = asNode(stmt.source);
    if (!isStringLiteral(source) || source.value !== "nsh/base") continue;
    for (const spec of asNodeArray(stmt.specifiers)) {
      if (spec.type !== "ImportSpecifier") continue;
      const imported = getImportedName(spec);
      const local = asNode(spec.local);
      if (imported === "Button" && isIdentifier(local)) {
        names.add(local.name);
      }
    }
  }
  return names;
}

function isCurrentRouteNameAccess(node: AstNode): boolean {
  if (getMemberPropertyName(node) !== "name") return false;
  const expr = asNode(node.object);
  if (!expr || expr.type !== "CallExpression") return false;
  const callee = asNode(expr.callee);
  return (
    isIdentifier(callee) &&
    callee.name === "currentRoute" &&
    asNodeArray(expr.arguments).length === 0
  );
}

function isCurrentRouteNameCall(node: AstNode): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = asNode(node.callee);
  return (
    isIdentifier(callee) &&
    callee.name === "currentRouteName" &&
    asNodeArray(node.arguments).length === 0
  );
}

function isInsideBindViewShortcutsWhen(
  node: AstNode,
  parentMap: WeakMap<AstNode, AstNode>,
): boolean {
  let cur: AstNode | undefined = parentMap.get(node);
  while (cur) {
    if (cur.type === "Property") {
      const key = asNode(cur.key);
      const isWhenKey =
        (isIdentifier(key) && key.name === "when") ||
        (key?.type === "Literal" && key.value === "when");
      if (isWhenKey) {
        const obj = parentMap.get(cur);
        const call = obj ? parentMap.get(obj) : undefined;
        if (call && call.type === "CallExpression") {
          const callee = asNode(call.callee);
          const args = asNodeArray(call.arguments);
          if (isIdentifier(callee) && callee.name === "bindViewShortcuts" && args[1] === obj) {
            return true;
          }
        }
      }
    }
    cur = parentMap.get(cur);
  }
  return false;
}

function isQueryTabAccess(rawNode: AstNode | null): boolean {
  let node = rawNode;
  while (node && node.type === "ChainExpression") {
    node = asNode(node.expression);
  }
  if (!node || node.type !== "MemberExpression") return false;
  if (getMemberPropertyName(node) !== "tab") return false;
  const obj = asNode(node.object);
  if (!obj) return false;
  return getMemberPropertyName(obj) === "query";
}

function isQueryTabComparison(node: AstNode): boolean {
  if (node.type !== "BinaryExpression") return false;
  const op = node.operator;
  if (op !== "===" && op !== "!==" && op !== "==" && op !== "!=") return false;
  return isQueryTabAccess(asNode(node.left)) || isQueryTabAccess(asNode(node.right));
}

function isInsideReactiveJsxContext(node: AstNode, parentMap: WeakMap<AstNode, AstNode>): boolean {
  let cur: AstNode | undefined = parentMap.get(node);
  while (cur) {
    if (isJsxAttribute(cur)) {
      const name = getJsxAttrName(cur);
      if (name !== null) {
        return !/^on[A-Z]/.test(name);
      }
    }
    if (isJsxExpressionContainer(cur)) {
      const p = parentMap.get(cur);
      if (p && (p.type === "JSXElement" || p.type === "JSXFragment")) {
        return true;
      }
    }
    if (cur.type === "Program") return false;
    cur = parentMap.get(cur);
  }
  return false;
}

function isModalCardClassCall(node: AstNode): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = asNode(node.callee);
  return isIdentifier(callee) && callee.name === "modalCardClass";
}

function collectClassStringsOutsideModalSeam(node: AstNode, out: string[]): void {
  if (isModalCardClassCall(node)) return;
  const strVal = getStringLiteralLikeValue(node);
  if (strVal !== null) {
    out.push(strVal);
    return;
  }
  if (node.type === "TemplateLiteral") {
    const quasis = asNodeArray(node.quasis);
    const expressions = asNodeArray(node.expressions);
    if (quasis[0]) out.push(templateElementText(quasis[0]));
    for (let i = 0; i < expressions.length; i += 1) {
      collectClassStringsOutsideModalSeam(expressions[i], out);
      if (quasis[i + 1]) out.push(templateElementText(quasis[i + 1]));
    }
    return;
  }
  forEachChild(node, (child) => collectClassStringsOutsideModalSeam(child, out));
}

function findRawFixedWidthPx(attr: AstNode): string | null {
  const value = asNode(attr.value);
  if (!value) return null;
  const strings: string[] = [];
  if (isStringLiteral(value)) {
    strings.push(value.value);
  } else if (isJsxExpressionContainer(value)) {
    const expr = getJsxExpression(value);
    if (expr) {
      collectClassStringsOutsideModalSeam(expr, strings);
    }
  }
  for (const s of strings) {
    for (const token of tokenizeClassString(s)) {
      if (FIXED_WIDTH_PX_TOKEN.test(token)) return token;
    }
  }
  return null;
}

function getClassAttribute(attrs: AstNode[]): AstNode | undefined {
  return attrs.find((prop) => {
    if (!isJsxAttribute(prop)) return false;
    const name = getJsxAttrName(prop);
    return name === "class" || name === "className";
  });
}

function collectComponentAliases(
  program: AstNode,
  componentName: string,
  matchesModule: (modulePath: string) => boolean,
): Set<string> {
  const names = new Set<string>([componentName]);
  for (const stmt of asNodeArray(program.body)) {
    if (stmt.type !== "ImportDeclaration") continue;
    const source = asNode(stmt.source);
    if (!isStringLiteral(source) || !matchesModule(source.value)) continue;
    for (const spec of asNodeArray(stmt.specifiers)) {
      if (spec.type !== "ImportSpecifier") continue;
      const imported = getImportedName(spec);
      const local = asNode(spec.local);
      if (imported === componentName && isIdentifier(local)) {
        names.add(local.name);
      }
    }
  }
  return names;
}

function isClassLikeAttrName(name: string): boolean {
  return name === "class" || name === "className" || name.endsWith("Class");
}

function unwrapParens(expr: AstNode): AstNode {
  let cur = expr;
  while (cur.type === "ParenthesizedExpression") {
    const inner = asNode(cur.expression);
    if (!inner) break;
    cur = inner;
  }
  return cur;
}

function isZeroArgCall(expr: AstNode, names: ReadonlySet<string>): boolean {
  const unwrapped = unwrapParens(expr);
  if (unwrapped.type !== "CallExpression") return false;
  const callee = asNode(unwrapped.callee);
  return (
    isIdentifier(callee) && asNodeArray(unwrapped.arguments).length === 0 && names.has(callee.name)
  );
}

function exprGuaranteesPhone(expr: AstNode, wideHelpers: ReadonlySet<string>): boolean {
  const unwrapped = unwrapParens(expr);
  if (unwrapped.type === "UnaryExpression" && unwrapped.operator === "!") {
    const arg = asNode(unwrapped.argument);
    return arg ? exprGuaranteesNonPhone(arg, wideHelpers) : false;
  }
  if (unwrapped.type === "LogicalExpression") {
    const left = asNode(unwrapped.left);
    const right = asNode(unwrapped.right);
    if (unwrapped.operator === "||") {
      return Boolean(
        (left && exprGuaranteesPhone(left, wideHelpers)) ||
        (right && exprGuaranteesPhone(right, wideHelpers)),
      );
    }
    if (unwrapped.operator === "&&") {
      return Boolean(
        left &&
        right &&
        exprGuaranteesPhone(left, wideHelpers) &&
        exprGuaranteesPhone(right, wideHelpers),
      );
    }
  }
  return isZeroArgCall(unwrapped, NARROW_TIER_HELPERS);
}

function exprGuaranteesNonPhone(expr: AstNode, wideHelpers: ReadonlySet<string>): boolean {
  const unwrapped = unwrapParens(expr);
  if (unwrapped.type === "UnaryExpression" && unwrapped.operator === "!") {
    const arg = asNode(unwrapped.argument);
    return arg ? exprGuaranteesPhone(arg, wideHelpers) : false;
  }
  if (unwrapped.type === "LogicalExpression") {
    const left = asNode(unwrapped.left);
    const right = asNode(unwrapped.right);
    if (unwrapped.operator === "&&") {
      return Boolean(
        (left && exprGuaranteesNonPhone(left, wideHelpers)) ||
        (right && exprGuaranteesNonPhone(right, wideHelpers)),
      );
    }
    if (unwrapped.operator === "||") {
      return Boolean(
        left &&
        right &&
        exprGuaranteesNonPhone(left, wideHelpers) &&
        exprGuaranteesNonPhone(right, wideHelpers),
      );
    }
  }
  return isZeroArgCall(unwrapped, wideHelpers);
}

function getIfWhenExpression(opening: AstNode): AstNode | null {
  if (getJsxOpeningTagName(opening) !== "If") return null;
  const whenAttr = getJsxAttributes(opening).find(
    (prop) => isJsxAttribute(prop) && getJsxAttrName(prop) === "when",
  );
  if (!whenAttr) return null;
  const value = asNode(whenAttr.value);
  if (!value || !isJsxExpressionContainer(value)) return null;
  return getJsxExpression(value);
}

function isGuardedFromPhone(
  node: AstNode,
  parentMap: WeakMap<AstNode, AstNode>,
  wideHelpers: ReadonlySet<string> = WIDE_TIER_HELPERS,
): boolean {
  let cur: AstNode = node;
  let parent: AstNode | undefined = parentMap.get(cur);
  while (parent) {
    if (parent.type === "ConditionalExpression") {
      const test = asNode(parent.test);
      if (test) {
        if (parent.consequent === cur && exprGuaranteesNonPhone(test, wideHelpers)) {
          return true;
        }
        if (parent.alternate === cur && exprGuaranteesPhone(test, wideHelpers)) {
          return true;
        }
      }
    }
    if (parent.type === "LogicalExpression" && parent.operator === "&&" && parent.right === cur) {
      const left = asNode(parent.left);
      if (left && exprGuaranteesNonPhone(left, wideHelpers)) {
        return true;
      }
    }
    if (parent.type === "IfStatement") {
      const test = asNode(parent.test);
      if (test) {
        if (parent.consequent === cur && exprGuaranteesNonPhone(test, wideHelpers)) {
          return true;
        }
        if (parent.alternate === cur && exprGuaranteesPhone(test, wideHelpers)) {
          return true;
        }
      }
    }
    if (parent.type === "JSXElement") {
      const opening = asNode(parent.openingElement);
      if (opening && cur !== opening) {
        const whenExpr = getIfWhenExpression(opening);
        if (whenExpr && exprGuaranteesNonPhone(whenExpr, wideHelpers)) {
          return true;
        }
      }
    }
    if (isJsxAttribute(parent) && getJsxAttrName(parent) === "else") {
      const opening = parentMap.get(parent);
      if (opening && opening.type === "JSXOpeningElement") {
        const whenExpr = getIfWhenExpression(opening);
        if (whenExpr && exprGuaranteesPhone(whenExpr, wideHelpers)) return true;
      }
    }
    cur = parent;
    parent = parentMap.get(cur);
  }
  return false;
}

function findOverwideMinWidthToken(value: string): { token: string; width: number } | null {
  for (const token of tokenizeClassString(value)) {
    const match = MIN_WIDTH_PX_TOKEN.exec(token);
    if (match) {
      const width = Number(match[1]);
      if (width > MOBILE_CONTENT_MAX_WIDTH_PX) {
        return { token, width };
      }
    }
  }
  return null;
}

function isTransparentDialogWrapper(opening: AstNode): boolean {
  const name = asNode(opening.name);
  if (!name) return false;
  if (isJsxIdentifier(name)) {
    return TRANSPARENT_DIALOG_WRAPPERS.has(name.name);
  }
  if (name.type === "JSXMemberExpression") {
    const prop = asNode(name.property);
    return isJsxIdentifier(prop) && prop.name === "Fragment";
  }
  return false;
}

function isComponentsModule(modulePath: string): boolean {
  return (
    modulePath === "components" ||
    modulePath.endsWith("/components") ||
    modulePath.endsWith("/AppDialog") ||
    modulePath.endsWith("/ModalCard")
  );
}

function isGuardedByTouchHelper(attr: AstNode): boolean {
  const value = asNode(attr.value);
  if (!value) return false;
  let found = false;
  const walk = (node: AstNode): void => {
    if (found) return;
    if (node.type === "CallExpression") {
      const callee = asNode(node.callee);
      if (
        isIdentifier(callee) &&
        (callee.name === "touchControlHeight" || callee.name === "isTouchUi")
      ) {
        found = true;
        return;
      }
    }
    forEachChild(node, walk);
  };
  walk(value);
  return found;
}

function exprGuaranteesTouch(expr: AstNode): boolean {
  const unwrapped = unwrapParens(expr);
  if (unwrapped.type === "UnaryExpression" && unwrapped.operator === "!") {
    const arg = asNode(unwrapped.argument);
    return arg ? exprGuaranteesNonPhone(arg, DESKTOP_WIDE_TIER_HELPERS) : false;
  }
  if (unwrapped.type === "LogicalExpression") {
    const left = asNode(unwrapped.left);
    const right = asNode(unwrapped.right);
    if (unwrapped.operator === "||") {
      return Boolean((left && exprGuaranteesTouch(left)) || (right && exprGuaranteesTouch(right)));
    }
    if (unwrapped.operator === "&&") {
      return Boolean(left && right && exprGuaranteesTouch(left) && exprGuaranteesTouch(right));
    }
  }
  return isZeroArgCall(unwrapped, TOUCH_UI_HELPERS);
}

function isInsideTouchTrueBranch(node: AstNode, parentMap: WeakMap<AstNode, AstNode>): boolean {
  let cur: AstNode = node;
  let parent: AstNode | undefined = parentMap.get(cur);
  while (parent) {
    if (parent.type === "ConditionalExpression") {
      const test = asNode(parent.test);
      if (test) {
        if (parent.consequent === cur && exprGuaranteesTouch(test)) return true;
        if (parent.alternate === cur && exprGuaranteesNonPhone(test, DESKTOP_WIDE_TIER_HELPERS)) {
          return true;
        }
      }
    }
    if (parent.type === "LogicalExpression" && parent.operator === "&&" && parent.right === cur) {
      const left = asNode(parent.left);
      if (left && exprGuaranteesTouch(left)) {
        return true;
      }
    }
    if (parent.type === "IfStatement") {
      const test = asNode(parent.test);
      if (test) {
        if (parent.consequent === cur && exprGuaranteesTouch(test)) return true;
        if (parent.alternate === cur && exprGuaranteesNonPhone(test, DESKTOP_WIDE_TIER_HELPERS)) {
          return true;
        }
      }
    }
    if (parent.type === "JSXElement") {
      const opening = asNode(parent.openingElement);
      if (opening && cur !== opening) {
        const whenExpr = getIfWhenExpression(opening);
        if (whenExpr && exprGuaranteesTouch(whenExpr)) {
          return true;
        }
      }
    }
    if (isJsxAttribute(parent) && getJsxAttrName(parent) === "else") {
      const opening = parentMap.get(parent);
      if (opening && opening.type === "JSXOpeningElement") {
        const whenExpr = getIfWhenExpression(opening);
        if (whenExpr && exprGuaranteesNonPhone(whenExpr, DESKTOP_WIDE_TIER_HELPERS)) return true;
      }
    }
    cur = parent;
    parent = parentMap.get(cur);
  }
  return false;
}

function isInsideDialogContainer(
  node: AstNode,
  parentMap: WeakMap<AstNode, AstNode>,
  appDialogNames: ReadonlySet<string>,
  modalCardNames: ReadonlySet<string>,
): boolean {
  let parent: AstNode | undefined = parentMap.get(node);
  while (parent) {
    if (parent.type === "JSXElement") {
      const opening = asNode(parent.openingElement);
      if (opening) {
        const tag = getJsxOpeningTagName(opening);
        if (appDialogNames.has(tag) || modalCardNames.has(tag)) return true;
      }
    }
    parent = parentMap.get(parent);
  }
  return false;
}

function elementHasPrimaryFill(opening: AstNode, stringConsts: Map<string, string>): boolean {
  const classAttr = getClassAttribute(getJsxAttributes(opening));
  if (!classAttr) return false;
  return resolveClassTextForCheck(classAttr, stringConsts).some((txt) =>
    tokenizeClassString(txt).some((t) => PRIMARY_ACTION_BG_TOKENS.has(t)),
  );
}

function subtreeHasPrimaryButton(
  node: AstNode,
  buttonNames: ReadonlySet<string>,
  stringConsts: Map<string, string>,
): boolean {
  let found = false;
  const walk = (cur: AstNode): void => {
    if (found) return;
    if (cur.type === "JSXElement") {
      const opening = asNode(cur.openingElement);
      if (!opening) return;
      const tag = getJsxOpeningTagName(opening);
      if (buttonNames.has(tag) && elementHasPrimaryFill(opening, stringConsts)) {
        found = true;
        return;
      }
      if (isTransparentDialogWrapper(opening)) {
        for (const prop of getJsxAttributes(opening)) {
          if (!isJsxAttribute(prop)) continue;
          const propName = getJsxAttrName(prop);
          const propValue = asNode(prop.value);
          if ((propName === "else" || propName === "fallback") && propValue) {
            walk(propValue);
          }
        }
        for (const child of asNodeArray(cur.children)) walk(child);
      }
      return;
    }
    if (cur.type === "JSXFragment") {
      for (const child of asNodeArray(cur.children)) walk(child);
      return;
    }
    if (isJsxExpressionContainer(cur)) {
      const expr = getJsxExpression(cur);
      if (expr) walk(expr);
      return;
    }
    if (cur.type === "ConditionalExpression") {
      const consequent = asNode(cur.consequent);
      const alternate = asNode(cur.alternate);
      if (consequent) walk(consequent);
      if (alternate) walk(alternate);
    }
  };
  walk(node);
  return found;
}

function unwrapJsxButtonRoot(btnNode: AstNode, parentMap: WeakMap<AstNode, AstNode>): AstNode {
  const parent = parentMap.get(btnNode);
  return parent && parent.type === "JSXElement" && parent.openingElement === btnNode
    ? parent
    : btnNode;
}

function isInsideSegmentedContainer(
  btnNode: AstNode,
  parentMap: WeakMap<AstNode, AstNode>,
  stringConsts: Map<string, string>,
): boolean {
  let parent: AstNode | undefined = parentMap.get(unwrapJsxButtonRoot(btnNode, parentMap));
  while (parent) {
    if (
      parent.type === "JSXExpressionContainer" ||
      parent.type === "CallExpression" ||
      parent.type === "MemberExpression" ||
      parent.type === "ArrowFunctionExpression" ||
      parent.type === "BlockStatement" ||
      parent.type === "ReturnStatement" ||
      parent.type === "ParenthesizedExpression"
    ) {
      parent = parentMap.get(parent);
      continue;
    }
    if (parent.type === "JSXElement") {
      const opening = asNode(parent.openingElement);
      if (!opening) return false;
      if (getJsxOpeningTagName(opening) !== "View") return false;
      const classAttr = getClassAttribute(getJsxAttributes(opening));
      if (!classAttr) return false;
      const branches = resolveClassTextForCheck(classAttr, stringConsts).map(tokenizeClassString);
      return branches.some(
        (tokens) =>
          tokens.includes("flex-row") && tokens.includes("p-0.5") && tokens.includes("border"),
      );
    }
    return false;
  }
  return false;
}

function isInModalFooterRow(
  btnNode: AstNode,
  parentMap: WeakMap<AstNode, AstNode>,
  buttonNames: ReadonlySet<string>,
  stringConsts: Map<string, string>,
): boolean {
  let parent: AstNode | undefined = parentMap.get(unwrapJsxButtonRoot(btnNode, parentMap));
  while (parent) {
    if (parent.type === "JSXElement") {
      const opening = asNode(parent.openingElement);
      if (opening && isTransparentDialogWrapper(opening)) {
        parent = parentMap.get(parent);
        continue;
      }
    }
    if (
      parent.type === "JSXFragment" ||
      parent.type === "JSXAttribute" ||
      parent.type === "JSXOpeningElement" ||
      parent.type === "JSXExpressionContainer" ||
      parent.type === "ConditionalExpression" ||
      parent.type === "ParenthesizedExpression"
    ) {
      parent = parentMap.get(parent);
      continue;
    }
    if (parent.type === "JSXElement") {
      const opening = asNode(parent.openingElement);
      if (!opening || getJsxOpeningTagName(opening) !== "View") return false;
      const classAttr = getClassAttribute(getJsxAttributes(opening));
      if (!classAttr) return false;
      const branches = resolveClassTextForCheck(classAttr, stringConsts).map(tokenizeClassString);
      const isFooterLayout = branches.some(
        (tokens) =>
          tokens.includes("flex-row") &&
          (tokens.includes("justify-end") || tokens.includes("justify-between")),
      );
      if (!isFooterLayout) return false;
      const isEndOnly = branches.some((tokens) => tokens.includes("justify-end"));
      if (isEndOnly) return true;
      return subtreeHasPrimaryButton(parent, buttonNames, stringConsts);
    }
    return false;
  }
  return false;
}

function isNotPlatformDesktopCheck(node: AstNode): boolean {
  if (node.type !== "UnaryExpression" || node.operator !== "!") return false;
  const rawArg = asNode(node.argument);
  if (!rawArg) return false;
  const operand = unwrapParens(rawArg);
  if (getMemberPropertyName(operand) !== "desktop") return false;
  const obj = asNode(operand.object);
  return isIdentifier(obj) && obj.name === "platform";
}

function isInsideKeymapEffect(node: AstNode, parentMap: WeakMap<AstNode, AstNode>): boolean {
  let parent: AstNode | undefined = parentMap.get(node);
  while (parent) {
    if (parent.type === "CallExpression") {
      const callee = asNode(parent.callee);
      if (isIdentifier(callee) && callee.name === "effect") {
        let hasKeymapBind = false;
        const walk = (cur: AstNode): void => {
          if (hasKeymapBind) return;
          if (cur.type === "CallExpression") {
            const innerCallee = asNode(cur.callee);
            if (innerCallee && getMemberPropertyName(innerCallee) === "bind") {
              const obj = asNode(innerCallee.object);
              if (isIdentifier(obj) && obj.name === "keymap") {
                hasKeymapBind = true;
                return;
              }
            }
          }
          forEachChild(cur, walk);
        };
        walk(parent);
        if (hasKeymapBind) return true;
      }
    }
    parent = parentMap.get(parent);
  }
  return false;
}

export function scanNshUiSource(relPath: string, content: string): NshUiGuardViolation[] {
  const normalizedPath = relPath.replaceAll("\\", "/");
  const isMobileWidthExempt = DESKTOP_ONLY_WIDTH_EXEMPT_FILES.has(normalizedPath);
  const isTouchExempt = DESKTOP_ONLY_TOUCH_EXEMPT_FILES.has(normalizedPath);
  const violations: NshUiGuardViolation[] = [];
  const { program: rawProgram } = parseSync(relPath, content, {
    sourceType: "module",
    lang: relPath.endsWith(".jsx") ? "jsx" : "tsx",
    preserveParens: true,
  });
  const program = rawProgram as unknown as AstNode;
  const lineStarts = computeLineStarts(content);
  const parentMap = buildParentMap(program);
  const buttonNames = collectButtonImports(program);
  const inputNames = collectComponentAliases(program, "Input", (m) => m === "nsh");
  const dataTableNames = collectComponentAliases(program, "DataTable", (m) => m === "nsh/base");
  const scrollableDataTableNames = collectComponentAliases(
    program,
    "ScrollableDataTable",
    (m) => m === "components" || m.endsWith("/components") || m.endsWith("/ScrollableDataTable"),
  );
  const appDialogNames = collectComponentAliases(program, "AppDialog", isComponentsModule);
  const modalCardNames = collectComponentAliases(program, "ModalCard", isComponentsModule);
  const stringConsts = collectStringConsts(program);
  const isTestApp = normalizedPath.endsWith("TestApp.tsx");
  const isViewFile = normalizedPath.startsWith("app/views/");
  const isShellFile = normalizedPath.startsWith("app/shell/");

  const visit = (node: AstNode): void => {
    if (
      !isTestApp &&
      (isViewFile || isShellFile) &&
      isNotPlatformDesktopCheck(node) &&
      !isInsideKeymapEffect(node, parentMap)
    ) {
      const { line, character } = getLineAndColumn(lineStarts, node.start);
      violations.push({
        file: relPath,
        line: line + 1,
        column: character + 1,
        rule: "ad-hoc-platform-desktop",
        detail:
          "视图与壳层禁止直接写 !platform.desktop 做触控/布局判断，请改用 app/state/responsive.ts 的 isTouchUi()（物理桌面快捷键 effect 除外）",
      });
    }
    if (
      !isTestApp &&
      isViewFile &&
      (isCurrentRouteNameAccess(node) || isCurrentRouteNameCall(node)) &&
      isInsideBindViewShortcutsWhen(node, parentMap)
    ) {
      const { line, character } = getLineAndColumn(lineStarts, node.start);
      violations.push({
        file: relPath,
        line: line + 1,
        column: character + 1,
        rule: "shortcut-raw-route-when",
        detail:
          'bindViewShortcuts 的 when 中禁止直接判断 currentRoute().name / currentRouteName()（收纳进「更多」时会失效），请改用 { view: "<route>" }',
      });
    }
    if (!isTestApp && isViewFile && isQueryTabComparison(node)) {
      const { line, character } = getLineAndColumn(lineStarts, node.start);
      violations.push({
        file: relPath,
        line: line + 1,
        column: character + 1,
        rule: "raw-query-tab-compare",
        detail:
          "app/views 中禁止直接比较 query?.tab（默认页签无 ?tab= 参数时会失效），请改用 app/state/router.ts 的 isActiveGroupMoreTab / resolveGroupMoreActiveTab / isViewRouteActive",
      });
    }
    if (isCurrentRouteNameAccess(node) && isInsideReactiveJsxContext(node, parentMap)) {
      const { line, character } = getLineAndColumn(lineStarts, node.start);
      violations.push({
        file: relPath,
        line: line + 1,
        column: character + 1,
        rule: "route-name-derived",
        detail:
          "JSX 响应式上下文中禁止直接读取 currentRoute().name（会订阅整对象引用导致仅改 query 时重算/重挂载），请改用 currentRouteName()",
      });
    }
    if (!isMobileWidthExempt && node.type === "JSXElement") {
      const parentOpening = asNode(node.openingElement);
      const parentTag = parentOpening ? getJsxOpeningTagName(parentOpening) : "";
      if (appDialogNames.has(parentTag)) {
        const checkDialogOpening = (childOpening: AstNode): void => {
          const childTag = getJsxOpeningTagName(childOpening);
          if (modalCardNames.has(childTag)) return;
          const classAttr = getClassAttribute(getJsxAttributes(childOpening));
          if (!classAttr) return;
          const fixedWidthToken = findRawFixedWidthPx(classAttr);
          if (fixedWidthToken) {
            const { line, character } = getLineAndColumn(lineStarts, childOpening.start);
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "dialog-fixed-width",
              detail: `<${parentTag}> 子节点 <${childTag}> 绕过统一弹窗接缝（ModalCard / modalCardClass）写了裸固定宽 ${fixedWidthToken}`,
            });
          }
        };

        const checkDialogWrapperAttrs = (opening: AstNode): void => {
          for (const prop of getJsxAttributes(opening)) {
            if (!isJsxAttribute(prop)) continue;
            const propName = getJsxAttrName(prop);
            if (propName !== "else" && propName !== "fallback") continue;
            const value = asNode(prop.value);
            if (value && isJsxExpressionContainer(value)) {
              const expr = getJsxExpression(value);
              if (expr) checkDialogNode(expr);
            }
          }
        };

        const checkDialogNode = (target: AstNode): void => {
          const cur = unwrapParens(target);
          if (cur.type === "JSXFragment") {
            for (const nested of asNodeArray(cur.children)) checkDialogNode(nested);
            return;
          }
          if (cur.type === "JSXElement") {
            const opening = asNode(cur.openingElement);
            if (!opening) return;
            if (isTransparentDialogWrapper(opening)) {
              checkDialogWrapperAttrs(opening);
              for (const nested of asNodeArray(cur.children)) checkDialogNode(nested);
              return;
            }
            checkDialogOpening(opening);
          }
        };

        for (const child of asNodeArray(node.children)) {
          checkDialogNode(child);
        }
      }
    }
    if (
      !isMobileWidthExempt &&
      isJsxAttribute(node) &&
      getJsxAttrName(node) === "showShortcutHints"
    ) {
      const value = asNode(node.value);
      const isBareBoolean = value === null;
      let isLiteralTrue = false;
      if (value && isJsxExpressionContainer(value)) {
        const expr = getJsxExpression(value);
        if (expr) {
          const unwrapped = unwrapParens(expr);
          isLiteralTrue = unwrapped.type === "Literal" && unwrapped.value === true;
        }
      }
      if (isBareBoolean || isLiteralTrue) {
        const { line, character } = getLineAndColumn(lineStarts, node.start);
        violations.push({
          file: relPath,
          line: line + 1,
          column: character + 1,
          rule: "bare-boolean-shortcut-hints",
          detail:
            "禁止向组件传裸布尔或字面量 true 的 showShortcutHints 属性，请改传 showShortcutHints={showShortcutHints()} 或显式条件表达式",
        });
      }
    }
    if (!isMobileWidthExempt && isJsxAttribute(node)) {
      const attrName = getJsxAttrName(node);
      const attrValue = asNode(node.value);
      if (attrName !== null && isClassLikeAttrName(attrName) && attrValue) {
        const checkMinWidthNode = (target: AstNode): void => {
          const strVal = getStringLiteralLikeValue(target);
          const text =
            strVal !== null
              ? strVal
              : target.type === "TemplateElement"
                ? templateElementText(target)
                : null;
          if (text !== null) {
            const match = findOverwideMinWidthToken(text);
            if (match) {
              const guardedFromPhone = isGuardedFromPhone(target, parentMap, WIDE_TIER_HELPERS);
              const guardedBeyondTablet =
                match.width <= TABLET_PORTRAIT_CONTENT_MAX_WIDTH_PX ||
                isGuardedFromPhone(target, parentMap, DESKTOP_WIDE_TIER_HELPERS);
              if (!guardedFromPhone) {
                const { line, character } = getLineAndColumn(lineStarts, target.start);
                violations.push({
                  file: relPath,
                  line: line + 1,
                  column: character + 1,
                  rule: "unguarded-min-width",
                  detail: `${match.token} 超过手机内容可用宽度 ${MOBILE_CONTENT_MAX_WIDTH_PX}px，且未受响应条件保护（如 !isPhoneTier() / isTabletPortraitTier() / !isMobileTier()）`,
                });
              } else if (!guardedBeyondTablet) {
                const { line, character } = getLineAndColumn(lineStarts, target.start);
                violations.push({
                  file: relPath,
                  line: line + 1,
                  column: character + 1,
                  rule: "unguarded-min-width",
                  detail: `${match.token} 超过平板竖屏可用宽度 ${TABLET_PORTRAIT_CONTENT_MAX_WIDTH_PX}px，仅受 isTabletPortraitTier() 保护时仍会在 600px 视口溢出`,
                });
              }
            }
            return;
          }
          forEachChild(target, checkMinWidthNode);
        };
        checkMinWidthNode(attrValue);
      }
    }
    if (node.type === "JSXOpeningElement") {
      const tag = getJsxOpeningTagName(node);
      const attrs = getJsxAttributes(node);
      if (!isTestApp && inputNames.has(tag)) {
        const classAttr = getClassAttribute(attrs);
        const classTexts = classAttr ? resolveClassTextForCheck(classAttr, stringConsts) : [];
        const hasPlaceholderClass = classTexts.some((txt) =>
          tokenizeClassString(txt).some((t) => PLACEHOLDER_TEXT_TOKEN.test(t)),
        );
        if (!hasPlaceholderClass && !hasPlaceholderColorStyle(attrs)) {
          const { line, character } = getLineAndColumn(lineStarts, node.start);
          violations.push({
            file: relPath,
            line: line + 1,
            column: character + 1,
            rule: "input-placeholder-color",
            detail: `<${tag}> 缺少显式 placeholder:text-* 或 placeholderColor（深色主题下会回退为暗黑灰默认色）`,
          });
        }
      }
      if (!isTestApp) {
        for (const prop of attrs) {
          if (!isJsxAttribute(prop)) continue;
          const propName = getJsxAttrName(prop);
          if (propName !== "inputClass" && propName !== "searchInputClass") continue;
          const texts = resolveClassTextForCheck(prop, stringConsts);
          if (
            texts.length > 0 &&
            !texts.some((txt) =>
              tokenizeClassString(txt).some((t) => PLACEHOLDER_TEXT_TOKEN.test(t)),
            )
          ) {
            const { line, character } = getLineAndColumn(lineStarts, prop.start);
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "input-placeholder-color",
              detail: `${propName} 缺少显式 placeholder:text-*（深色主题下会回退为暗黑灰默认色）`,
            });
          }
        }
      }
      if (!isTestApp && isViewFile && (buttonNames.has(tag) || inputNames.has(tag))) {
        const classAttr = getClassAttribute(attrs);
        if (classAttr) {
          const branches = resolveClassTextForCheck(classAttr, stringConsts).map(
            tokenizeClassString,
          );
          if (
            branches.some((tokens) => tokens.includes("h-8") && tokens.includes("rounded-[8px]"))
          ) {
            const { line, character } = getLineAndColumn(lineStarts, node.start);
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "h8-control-radius",
              detail: `h-8 <${tag}> 请统一使用 rounded-[6px]，禁止混用 rounded-[8px]`,
            });
          }
        }
      }
      if (!isTestApp && tag === "View") {
        const classAttr = getClassAttribute(attrs);
        if (classAttr) {
          const branches = resolveClassTextForCheck(classAttr, stringConsts).map(
            tokenizeClassString,
          );
          const badWrap = branches.some(
            (tokens) =>
              tokens.includes("flex-1") &&
              tokens.includes("flex-row") &&
              tokens.includes("flex-wrap") &&
              tokens.includes("items-center") &&
              !tokens.includes("justify-between") &&
              !tokens.includes("content-center"),
          );
          if (badWrap) {
            const { line, character } = getLineAndColumn(lineStarts, node.start);
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "flex-wrap-content-center",
              detail:
                "flex-1 flex-row flex-wrap items-center 容器缺少 content-center（多行 flex 下会贴顶错位）",
            });
          }
        }
      }
      if (!isTestApp && (dataTableNames.has(tag) || scrollableDataTableNames.has(tag))) {
        for (const prop of attrs) {
          if (!isJsxAttribute(prop)) continue;
          const propName = getJsxAttrName(prop);
          const value = asNode(prop.value);
          if (!value || !isJsxExpressionContainer(value)) continue;
          const rawExpr = getJsxExpression(value);
          if (!rawExpr) continue;
          const expr = unwrapParens(rawExpr);
          if (!isNumericLiteral(expr)) continue;
          const val = expr.value;
          if (propName === "headerHeight" && val !== REQUIRED_HEADER_HEIGHT) {
            const { line, character } = getLineAndColumn(lineStarts, prop.start);
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "datatable-height-scale",
              detail: `<${tag}> headerHeight 须统一为 ${REQUIRED_HEADER_HEIGHT}（当前 ${val}）`,
            });
          }
          if (propName === "rowHeight" && DISALLOWED_ROW_HEIGHTS.has(val)) {
            const { line, character } = getLineAndColumn(lineStarts, prop.start);
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "datatable-height-scale",
              detail: `<${tag}> rowHeight 禁止零散值 ${val}，单行紧凑表请统一为 36`,
            });
          }
        }
      }
      if (buttonNames.has(tag)) {
        const classAttr = getClassAttribute(attrs);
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
              const { line, character } = getLineAndColumn(lineStarts, node.start);
              violations.push({
                file: relPath,
                line: line + 1,
                column: character + 1,
                rule: "button-alignment",
                detail: `固定高度的 <${tag}> 缺少显式对齐类名（${missing.join(" / ")}），GTK4 下文字会贴左上角`,
              });
            }
          }
          if (!isTestApp && !isTouchExempt && !isGuardedByTouchHelper(classAttr)) {
            const resolvedBranches = resolveClassTextForCheck(classAttr, stringConsts).map(
              tokenizeClassString,
            );
            const sub48Token = resolvedBranches.flat().find((t) => SUB_48_HEIGHT_TOKEN.test(t));
            if (sub48Token) {
              const inDesktopOnlyBranch = isGuardedFromPhone(
                node,
                parentMap,
                DESKTOP_WIDE_TIER_HELPERS,
              );
              const inDialog = isInsideDialogContainer(
                node,
                parentMap,
                appDialogNames,
                modalCardNames,
              );
              if (inDialog && !inDesktopOnlyBranch) {
                const isSegmented = isInsideSegmentedContainer(node, parentMap, stringConsts);
                const isPrimary =
                  !isSegmented &&
                  resolvedBranches.some((tokens) =>
                    tokens.some((t) => PRIMARY_ACTION_BG_TOKENS.has(t)),
                  );
                const inFooter = isInModalFooterRow(node, parentMap, buttonNames, stringConsts);
                if (isPrimary || inFooter) {
                  const { line, character } = getLineAndColumn(lineStarts, node.start);
                  violations.push({
                    file: relPath,
                    line: line + 1,
                    column: character + 1,
                    rule: "dialog-touch-button-height",
                    detail: `移动端可达弹窗内主操作/底栏 <${tag}> 固定高度 ${sub48Token} 低于 48px，请改用 touchControlHeight(...) 或 min-h-12 py-1（ADR-0088）`,
                  });
                }
              }
              const isFullWidth = resolvedBranches.some((tokens) => tokens.includes("w-full"));
              if (isFullWidth && isInsideTouchTrueBranch(node, parentMap)) {
                const { line, character } = getLineAndColumn(lineStarts, node.start);
                violations.push({
                  file: relPath,
                  line: line + 1,
                  column: character + 1,
                  rule: "touch-branch-full-width-button-height",
                  detail: `触控/移动分支内 w-full <${tag}> 固定高度 ${sub48Token} 低于 48px，请改用 min-h-12 py-1（ADR-0088）`,
                });
              }
            }
          }
        }
      }
    }
    forEachChild(node, visit);
  };

  visit(program);
  if (!isTestApp) {
    violations.push(...collectRenderCellUncachedViolations(relPath, program, lineStarts));
  }
  return violations;
}

export function scanNshUiGuards(repoRoot: string): NshUiGuardViolation[] {
  const appDir = join(repoRoot, "app");
  if (!existsSync(appDir)) return [];
  const files = walkTextFiles(appDir, "app", {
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
    "✓ NSH UI 守门通过（固定高度 <Button> 显式对齐、禁用 JSX 直读 currentRoute().name、移动端宽度防回退、触控 48px 与禁裸 !platform.desktop、Input placeholder、h-8 圆角、flex-wrap content-center、DataTable 行高与 renderCell 禁未缓存派生规范）",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
