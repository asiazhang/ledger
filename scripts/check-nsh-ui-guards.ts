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

function isAsyncFunction(
  node: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration,
): boolean {
  return Boolean(node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword));
}

function isEventHandlerJsxAttr(node: ts.Node): boolean {
  return ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && /^on[A-Z]/.test(node.name.text);
}

function isZeroArgFunctionLike(
  node: ts.Node,
): node is ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration {
  return (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) &&
    node.parameters.length === 0 &&
    node.body !== undefined &&
    !isAsyncFunction(node)
  );
}

function collectLocalZeroArgFunctions(
  scopeNode: ts.FunctionLikeDeclaration,
): Map<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration> {
  const map = new Map<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration>();
  const body = scopeNode.body;
  if (!body || !ts.isBlock(body)) return map;
  for (const stmt of body.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && isZeroArgFunctionLike(stmt)) {
      map.set(stmt.name.text, stmt);
      continue;
    }
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
      const init = unwrapParens(decl.initializer);
      if (isZeroArgFunctionLike(init)) {
        map.set(decl.name.text, init);
      }
    }
  }
  return map;
}

function hasExpensiveDerivation(
  fnBody: ts.Node,
  localFns: Set<string>,
  calledLocal: Set<string>,
): boolean {
  let found = false;
  const walk = (node: ts.Node): void => {
    if (found) return;
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "renderCell"
    ) {
      return;
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrapParens(node.expression);
      if (
        ts.isPropertyAccessExpression(callee) &&
        RENDER_CELL_ARRAY_METHODS.has(callee.name.text)
      ) {
        found = true;
        return;
      }
      if (ts.isIdentifier(callee)) {
        if (RENDER_CELL_EXPENSIVE_HELPERS.has(callee.text)) {
          found = true;
          return;
        }
        if (localFns.has(callee.text)) {
          calledLocal.add(callee.text);
        }
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(fnBody);
  return found;
}

function computeUncachedDerivedFunctions(
  localFns: Map<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration>,
): Set<string> {
  const names = new Set(localFns.keys());
  const expensive = new Set<string>();
  const deps = new Map<string, Set<string>>();
  for (const [name, fn] of localFns) {
    const calledLocal = new Set<string>();
    if (fn.body && hasExpensiveDerivation(fn.body, names, calledLocal)) {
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
  sourceFile: ts.SourceFile,
): NshUiGuardViolation[] {
  const violations: NshUiGuardViolation[] = [];
  const reported = new Set<string>();
  const report = (node: ts.Node, detail: string): void => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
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
    renderFn: ts.Node,
    uncachedDerived: Set<string>,
    isComponentScope: boolean,
  ): void => {
    const walk = (node: ts.Node): void => {
      if (isEventHandlerJsxAttr(node)) {
        return;
      }
      if (ts.isCallExpression(node)) {
        const callee = unwrapParens(node.expression);
        if (isComponentScope && ts.isIdentifier(callee) && uncachedDerived.has(callee.text)) {
          report(
            node,
            `renderCell 内调用未缓存派生函数 ${callee.text}()，请改为 computed(() => ...)（或预建 Map），避免逐单元格重复过滤/排序/切片`,
          );
          return;
        }
        if (
          ts.isPropertyAccessExpression(callee) &&
          RENDER_CELL_DIRECT_METHODS.has(callee.name.text)
        ) {
          report(
            node,
            `renderCell 内直接调用 .${callee.name.text}()，请将派生结果提取为 computed(() => ...) 或预建 Map`,
          );
          return;
        }
        if (ts.isIdentifier(callee) && RENDER_CELL_EXPENSIVE_HELPERS.has(callee.text)) {
          report(
            node,
            `renderCell 内直接调用 ${callee.text}()，请将过滤/排序结果提取为 computed(() => ...)`,
          );
          return;
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(renderFn);
  };

  const checkScope = (scopeNode: ts.FunctionLikeDeclaration): void => {
    const localFns = collectLocalZeroArgFunctions(scopeNode);
    const uncachedDerived = computeUncachedDerivedFunctions(localFns);
    const visit = (node: ts.Node): void => {
      if (node !== scopeNode && ts.isFunctionDeclaration(node)) {
        return;
      }
      if (
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "renderCell"
      ) {
        const init = unwrapParens(node.initializer);
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          checkRenderCellBody(init.body, uncachedDerived, true);
          return;
        }
      }
      if (
        ts.isMethodDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "renderCell" &&
        node.body
      ) {
        checkRenderCellBody(node.body, uncachedDerived, true);
        return;
      }
      ts.forEachChild(node, visit);
    };
    if (scopeNode.body) {
      visit(scopeNode.body);
    }
  };

  const walkScopes = (node: ts.Node): void => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node)
    ) {
      if (node.body && ts.isBlock(node.body)) {
        checkScope(node);
      }
    }
    ts.forEachChild(node, walkScopes);
  };
  walkScopes(sourceFile);
  return violations;
}

function collectStringConsts(sourceFile: ts.SourceFile): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isStringLiteralLike(unwrapParens(node.initializer))
    ) {
      map.set(node.name.text, (unwrapParens(node.initializer) as ts.StringLiteralLike).text);
    }
    ts.forEachChild(node, walk);
  };
  walk(sourceFile);
  return map;
}

function resolveClassTextForCheck(
  attr: ts.JsxAttribute,
  stringConsts: Map<string, string>,
): string[] {
  if (!attr.initializer) return [];
  if (ts.isStringLiteral(attr.initializer)) return [attr.initializer.text];
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = unwrapParens(attr.initializer.expression);
    if (ts.isIdentifier(expr)) {
      const resolved = stringConsts.get(expr.text);
      return resolved !== undefined ? [resolved] : [];
    }
    return collectTokenBranches(expr).map((tokens) => tokens.join(" "));
  }
  return [];
}

function hasPlaceholderColorStyle(attrs: ts.JsxAttributes): boolean {
  for (const prop of attrs.properties) {
    if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
    if (prop.name.text !== "style") continue;
    if (
      !prop.initializer ||
      !ts.isJsxExpression(prop.initializer) ||
      !prop.initializer.expression
    ) {
      continue;
    }
    const expr = unwrapParens(prop.initializer.expression);
    if (!ts.isObjectLiteralExpression(expr)) continue;
    for (const p of expr.properties) {
      if (
        ts.isPropertyAssignment(p) &&
        ((ts.isIdentifier(p.name) && p.name.text === "placeholderColor") ||
          (ts.isStringLiteral(p.name) && p.name.text === "placeholderColor"))
      ) {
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

function isModalCardClassCall(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "modalCardClass"
  );
}

function collectClassStringsOutsideModalSeam(node: ts.Node, out: string[]): void {
  if (isModalCardClassCall(node)) return;
  if (ts.isStringLiteralLike(node)) {
    out.push(node.text);
    return;
  }
  if (ts.isTemplateExpression(node)) {
    out.push(node.head.text);
    for (const span of node.templateSpans) {
      collectClassStringsOutsideModalSeam(span.expression, out);
      out.push(span.literal.text);
    }
    return;
  }
  ts.forEachChild(node, (child) => collectClassStringsOutsideModalSeam(child, out));
}

function findRawFixedWidthPx(attr: ts.JsxAttribute): string | null {
  if (!attr.initializer) return null;
  const strings: string[] = [];
  if (ts.isStringLiteral(attr.initializer)) {
    strings.push(attr.initializer.text);
  } else if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    collectClassStringsOutsideModalSeam(attr.initializer.expression, strings);
  }
  for (const s of strings) {
    for (const token of tokenizeClassString(s)) {
      if (FIXED_WIDTH_PX_TOKEN.test(token)) return token;
    }
  }
  return null;
}

function getClassAttribute(attrs: ts.JsxAttributes): ts.JsxAttribute | undefined {
  return attrs.properties.find(
    (prop): prop is ts.JsxAttribute =>
      ts.isJsxAttribute(prop) &&
      ts.isIdentifier(prop.name) &&
      (prop.name.text === "class" || prop.name.text === "className"),
  );
}

function collectComponentAliases(
  sourceFile: ts.SourceFile,
  componentName: string,
  matchesModule: (modulePath: string) => boolean,
): Set<string> {
  const names = new Set<string>([componentName]);
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt)) continue;
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (!matchesModule(stmt.moduleSpecifier.text)) continue;
    const named = stmt.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    for (const el of named.elements) {
      const imported = el.propertyName?.text ?? el.name.text;
      if (imported === componentName) {
        names.add(el.name.text);
      }
    }
  }
  return names;
}

function isClassLikeAttrName(name: string): boolean {
  return name === "class" || name === "className" || name.endsWith("Class");
}

function unwrapParens(expr: ts.Expression): ts.Expression {
  let cur = expr;
  while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
  return cur;
}

function isZeroArgCall(expr: ts.Expression, names: ReadonlySet<string>): boolean {
  const unwrapped = unwrapParens(expr);
  return (
    ts.isCallExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    unwrapped.arguments.length === 0 &&
    names.has(unwrapped.expression.text)
  );
}

function exprGuaranteesPhone(expr: ts.Expression, wideHelpers: ReadonlySet<string>): boolean {
  const unwrapped = unwrapParens(expr);
  if (
    ts.isPrefixUnaryExpression(unwrapped) &&
    unwrapped.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return exprGuaranteesNonPhone(unwrapped.operand, wideHelpers);
  }
  if (ts.isBinaryExpression(unwrapped)) {
    if (unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      return (
        exprGuaranteesPhone(unwrapped.left, wideHelpers) ||
        exprGuaranteesPhone(unwrapped.right, wideHelpers)
      );
    }
    if (unwrapped.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return (
        exprGuaranteesPhone(unwrapped.left, wideHelpers) &&
        exprGuaranteesPhone(unwrapped.right, wideHelpers)
      );
    }
  }
  return isZeroArgCall(unwrapped, NARROW_TIER_HELPERS);
}

function exprGuaranteesNonPhone(expr: ts.Expression, wideHelpers: ReadonlySet<string>): boolean {
  const unwrapped = unwrapParens(expr);
  if (
    ts.isPrefixUnaryExpression(unwrapped) &&
    unwrapped.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return exprGuaranteesPhone(unwrapped.operand, wideHelpers);
  }
  if (ts.isBinaryExpression(unwrapped)) {
    if (unwrapped.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return (
        exprGuaranteesNonPhone(unwrapped.left, wideHelpers) ||
        exprGuaranteesNonPhone(unwrapped.right, wideHelpers)
      );
    }
    if (unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      return (
        exprGuaranteesNonPhone(unwrapped.left, wideHelpers) &&
        exprGuaranteesNonPhone(unwrapped.right, wideHelpers)
      );
    }
  }
  return isZeroArgCall(unwrapped, wideHelpers);
}

function getIfWhenExpression(opening: ts.JsxOpeningLikeElement): ts.Expression | null {
  if (!ts.isIdentifier(opening.tagName) || opening.tagName.text !== "If") return null;
  const whenAttr = opening.attributes.properties.find(
    (prop): prop is ts.JsxAttribute =>
      ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === "when",
  );
  if (!whenAttr?.initializer || !ts.isJsxExpression(whenAttr.initializer)) return null;
  return whenAttr.initializer.expression ?? null;
}

function isGuardedFromPhone(
  node: ts.Node,
  wideHelpers: ReadonlySet<string> = WIDE_TIER_HELPERS,
): boolean {
  let cur: ts.Node = node;
  let parent: ts.Node | undefined = cur.parent;
  while (parent) {
    if (ts.isConditionalExpression(parent)) {
      if (parent.whenTrue === cur && exprGuaranteesNonPhone(parent.condition, wideHelpers)) {
        return true;
      }
      if (parent.whenFalse === cur && exprGuaranteesPhone(parent.condition, wideHelpers)) {
        return true;
      }
    }
    if (
      ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      parent.right === cur &&
      exprGuaranteesNonPhone(parent.left, wideHelpers)
    ) {
      return true;
    }
    if (ts.isIfStatement(parent)) {
      if (parent.thenStatement === cur && exprGuaranteesNonPhone(parent.expression, wideHelpers)) {
        return true;
      }
      if (parent.elseStatement === cur && exprGuaranteesPhone(parent.expression, wideHelpers)) {
        return true;
      }
    }
    if (ts.isJsxElement(parent)) {
      const whenExpr = getIfWhenExpression(parent.openingElement);
      if (
        whenExpr &&
        cur !== parent.openingElement &&
        exprGuaranteesNonPhone(whenExpr, wideHelpers)
      ) {
        return true;
      }
    }
    if (
      ts.isJsxAttribute(parent) &&
      ts.isIdentifier(parent.name) &&
      parent.name.text === "else" &&
      parent.parent &&
      ts.isJsxAttributes(parent.parent) &&
      parent.parent.parent &&
      (ts.isJsxOpeningElement(parent.parent.parent) ||
        ts.isJsxSelfClosingElement(parent.parent.parent))
    ) {
      const whenExpr = getIfWhenExpression(parent.parent.parent);
      if (whenExpr && exprGuaranteesPhone(whenExpr, wideHelpers)) return true;
    }
    cur = parent;
    parent = parent.parent;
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

function isTransparentDialogWrapper(opening: ts.JsxOpeningLikeElement): boolean {
  if (ts.isIdentifier(opening.tagName)) {
    return TRANSPARENT_DIALOG_WRAPPERS.has(opening.tagName.text);
  }
  if (ts.isPropertyAccessExpression(opening.tagName)) {
    return opening.tagName.name.text === "Fragment";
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

function isGuardedByTouchHelper(attr: ts.JsxAttribute): boolean {
  if (!attr.initializer) return false;
  let found = false;
  const walk = (node: ts.Node): void => {
    if (found) return;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (node.expression.text === "touchControlHeight" || node.expression.text === "isTouchUi")
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, walk);
  };
  walk(attr.initializer);
  return found;
}

function exprGuaranteesTouch(expr: ts.Expression): boolean {
  const unwrapped = unwrapParens(expr);
  if (
    ts.isPrefixUnaryExpression(unwrapped) &&
    unwrapped.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return exprGuaranteesNonPhone(unwrapped.operand, DESKTOP_WIDE_TIER_HELPERS);
  }
  if (ts.isBinaryExpression(unwrapped)) {
    if (unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      return exprGuaranteesTouch(unwrapped.left) || exprGuaranteesTouch(unwrapped.right);
    }
    if (unwrapped.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return exprGuaranteesTouch(unwrapped.left) && exprGuaranteesTouch(unwrapped.right);
    }
  }
  return isZeroArgCall(unwrapped, TOUCH_UI_HELPERS);
}

function isInsideTouchTrueBranch(node: ts.Node): boolean {
  let cur: ts.Node = node;
  let parent: ts.Node | undefined = cur.parent;
  while (parent) {
    if (ts.isConditionalExpression(parent)) {
      if (parent.whenTrue === cur && exprGuaranteesTouch(parent.condition)) return true;
      if (
        parent.whenFalse === cur &&
        exprGuaranteesNonPhone(parent.condition, DESKTOP_WIDE_TIER_HELPERS)
      ) {
        return true;
      }
    }
    if (
      ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      parent.right === cur &&
      exprGuaranteesTouch(parent.left)
    ) {
      return true;
    }
    if (ts.isIfStatement(parent)) {
      if (parent.thenStatement === cur && exprGuaranteesTouch(parent.expression)) return true;
      if (
        parent.elseStatement === cur &&
        exprGuaranteesNonPhone(parent.expression, DESKTOP_WIDE_TIER_HELPERS)
      ) {
        return true;
      }
    }
    if (ts.isJsxElement(parent)) {
      const whenExpr = getIfWhenExpression(parent.openingElement);
      if (whenExpr && cur !== parent.openingElement && exprGuaranteesTouch(whenExpr)) {
        return true;
      }
    }
    if (
      ts.isJsxAttribute(parent) &&
      ts.isIdentifier(parent.name) &&
      parent.name.text === "else" &&
      parent.parent &&
      ts.isJsxAttributes(parent.parent) &&
      parent.parent.parent &&
      (ts.isJsxOpeningElement(parent.parent.parent) ||
        ts.isJsxSelfClosingElement(parent.parent.parent))
    ) {
      const whenExpr = getIfWhenExpression(parent.parent.parent);
      if (whenExpr && exprGuaranteesNonPhone(whenExpr, DESKTOP_WIDE_TIER_HELPERS)) return true;
    }
    cur = parent;
    parent = cur.parent;
  }
  return false;
}

function isInsideDialogContainer(
  node: ts.Node,
  appDialogNames: ReadonlySet<string>,
  modalCardNames: ReadonlySet<string>,
): boolean {
  let parent: ts.Node | undefined = node.parent;
  while (parent) {
    if (ts.isJsxElement(parent) && ts.isIdentifier(parent.openingElement.tagName)) {
      const tag = parent.openingElement.tagName.text;
      if (appDialogNames.has(tag) || modalCardNames.has(tag)) return true;
    }
    parent = parent.parent;
  }
  return false;
}

function elementHasPrimaryFill(
  opening: ts.JsxOpeningLikeElement,
  stringConsts: Map<string, string>,
): boolean {
  const classAttr = getClassAttribute(opening.attributes);
  if (!classAttr) return false;
  return resolveClassTextForCheck(classAttr, stringConsts).some((txt) =>
    tokenizeClassString(txt).some((t) => PRIMARY_ACTION_BG_TOKENS.has(t)),
  );
}

function subtreeHasPrimaryButton(
  node: ts.Node,
  buttonNames: ReadonlySet<string>,
  stringConsts: Map<string, string>,
): boolean {
  let found = false;
  const walk = (cur: ts.Node): void => {
    if (found) return;
    if (ts.isJsxElement(cur)) {
      const tag = ts.isIdentifier(cur.openingElement.tagName)
        ? cur.openingElement.tagName.text
        : "";
      if (buttonNames.has(tag) && elementHasPrimaryFill(cur.openingElement, stringConsts)) {
        found = true;
        return;
      }
      if (isTransparentDialogWrapper(cur.openingElement)) {
        for (const prop of cur.openingElement.attributes.properties) {
          if (
            ts.isJsxAttribute(prop) &&
            ts.isIdentifier(prop.name) &&
            (prop.name.text === "else" || prop.name.text === "fallback") &&
            prop.initializer
          ) {
            walk(prop.initializer);
          }
        }
        for (const child of cur.children) walk(child);
      }
      return;
    }
    if (ts.isJsxSelfClosingElement(cur)) {
      const tag = ts.isIdentifier(cur.tagName) ? cur.tagName.text : "";
      if (buttonNames.has(tag) && elementHasPrimaryFill(cur, stringConsts)) {
        found = true;
      }
      return;
    }
    if (ts.isJsxFragment(cur)) {
      for (const child of cur.children) walk(child);
      return;
    }
    if (ts.isJsxExpression(cur) && cur.expression) {
      walk(cur.expression);
      return;
    }
    if (ts.isConditionalExpression(cur)) {
      walk(cur.whenTrue);
      walk(cur.whenFalse);
    }
  };
  walk(node);
  return found;
}

function unwrapJsxButtonRoot(btnNode: ts.Node): ts.Node {
  return btnNode.parent &&
    ts.isJsxElement(btnNode.parent) &&
    btnNode.parent.openingElement === btnNode
    ? btnNode.parent
    : btnNode;
}

function isInsideSegmentedContainer(btnNode: ts.Node, stringConsts: Map<string, string>): boolean {
  let parent: ts.Node | undefined = unwrapJsxButtonRoot(btnNode).parent;
  while (parent) {
    if (
      ts.isJsxExpression(parent) ||
      ts.isCallExpression(parent) ||
      ts.isPropertyAccessExpression(parent) ||
      ts.isArrowFunction(parent) ||
      ts.isBlock(parent) ||
      ts.isReturnStatement(parent) ||
      ts.isParenthesizedExpression(parent)
    ) {
      parent = parent.parent;
      continue;
    }
    if (ts.isJsxElement(parent) && ts.isIdentifier(parent.openingElement.tagName)) {
      if (parent.openingElement.tagName.text !== "View") return false;
      const classAttr = getClassAttribute(parent.openingElement.attributes);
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
  btnNode: ts.Node,
  buttonNames: ReadonlySet<string>,
  stringConsts: Map<string, string>,
): boolean {
  let parent: ts.Node | undefined = unwrapJsxButtonRoot(btnNode).parent;
  while (parent) {
    if (ts.isJsxElement(parent) && isTransparentDialogWrapper(parent.openingElement)) {
      parent = parent.parent;
      continue;
    }
    if (
      ts.isJsxFragment(parent) ||
      ts.isJsxAttribute(parent) ||
      ts.isJsxAttributes(parent) ||
      ts.isJsxExpression(parent) ||
      ts.isConditionalExpression(parent) ||
      ts.isParenthesizedExpression(parent)
    ) {
      parent = parent.parent;
      continue;
    }
    if (ts.isJsxElement(parent) && ts.isIdentifier(parent.openingElement.tagName)) {
      if (parent.openingElement.tagName.text !== "View") return false;
      const classAttr = getClassAttribute(parent.openingElement.attributes);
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

function isNotPlatformDesktopCheck(node: ts.Node): boolean {
  if (!ts.isPrefixUnaryExpression(node) || node.operator !== ts.SyntaxKind.ExclamationToken) {
    return false;
  }
  const operand = unwrapParens(node.operand);
  return (
    ts.isPropertyAccessExpression(operand) &&
    ts.isIdentifier(operand.expression) &&
    operand.expression.text === "platform" &&
    operand.name.text === "desktop"
  );
}

function isInsideKeymapEffect(node: ts.Node): boolean {
  let parent: ts.Node | undefined = node.parent;
  while (parent) {
    if (
      ts.isCallExpression(parent) &&
      ts.isIdentifier(parent.expression) &&
      parent.expression.text === "effect"
    ) {
      let hasKeymapBind = false;
      const walk = (cur: ts.Node): void => {
        if (hasKeymapBind) return;
        if (
          ts.isCallExpression(cur) &&
          ts.isPropertyAccessExpression(cur.expression) &&
          ts.isIdentifier(cur.expression.expression) &&
          cur.expression.expression.text === "keymap" &&
          cur.expression.name.text === "bind"
        ) {
          hasKeymapBind = true;
          return;
        }
        ts.forEachChild(cur, walk);
      };
      walk(parent);
      if (hasKeymapBind) return true;
    }
    parent = parent.parent;
  }
  return false;
}

export function scanNshUiSource(relPath: string, content: string): NshUiGuardViolation[] {
  const normalizedPath = relPath.replaceAll("\\", "/");
  const isMobileWidthExempt = DESKTOP_ONLY_WIDTH_EXEMPT_FILES.has(normalizedPath);
  const isTouchExempt = DESKTOP_ONLY_TOUCH_EXEMPT_FILES.has(normalizedPath);
  const violations: NshUiGuardViolation[] = [];
  const sourceFile = ts.createSourceFile(
    relPath,
    content,
    ts.ScriptTarget.Latest,
    true,
    relPath.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX,
  );
  const buttonNames = collectButtonImports(sourceFile);
  const inputNames = collectComponentAliases(sourceFile, "Input", (m) => m === "nsh");
  const dataTableNames = collectComponentAliases(sourceFile, "DataTable", (m) => m === "nsh/base");
  const scrollableDataTableNames = collectComponentAliases(
    sourceFile,
    "ScrollableDataTable",
    (m) => m === "components" || m.endsWith("/components") || m.endsWith("/ScrollableDataTable"),
  );
  const appDialogNames = collectComponentAliases(sourceFile, "AppDialog", isComponentsModule);
  const modalCardNames = collectComponentAliases(sourceFile, "ModalCard", isComponentsModule);
  const stringConsts = collectStringConsts(sourceFile);
  const isTestApp = normalizedPath.endsWith("TestApp.tsx");
  const isViewFile = normalizedPath.startsWith("app/views/");
  const isShellFile = normalizedPath.startsWith("app/shell/");

  const visit = (node: ts.Node): void => {
    if (
      !isTestApp &&
      (isViewFile || isShellFile) &&
      isNotPlatformDesktopCheck(node) &&
      !isInsideKeymapEffect(node)
    ) {
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      );
      violations.push({
        file: relPath,
        line: line + 1,
        column: character + 1,
        rule: "ad-hoc-platform-desktop",
        detail:
          "视图与壳层禁止直接写 !platform.desktop 做触控/布局判断，请改用 app/state/responsive.ts 的 isTouchUi()（物理桌面快捷键 effect 除外）",
      });
    }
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
    if (!isMobileWidthExempt && ts.isJsxElement(node)) {
      const parentTag = ts.isIdentifier(node.openingElement.tagName)
        ? node.openingElement.tagName.text
        : "";
      if (appDialogNames.has(parentTag)) {
        const checkDialogOpening = (childOpening: ts.JsxOpeningLikeElement): void => {
          const childTag = ts.isIdentifier(childOpening.tagName) ? childOpening.tagName.text : "";
          if (modalCardNames.has(childTag)) return;
          const classAttr = getClassAttribute(childOpening.attributes);
          if (!classAttr) return;
          const fixedWidthToken = findRawFixedWidthPx(classAttr);
          if (fixedWidthToken) {
            const { line, character } = sourceFile.getLineAndCharacterOfPosition(
              childOpening.getStart(sourceFile),
            );
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "dialog-fixed-width",
              detail: `<${parentTag}> 子节点 <${childTag}> 绕过统一弹窗接缝（ModalCard / modalCardClass）写了裸固定宽 ${fixedWidthToken}`,
            });
          }
        };

        const checkDialogWrapperAttrs = (opening: ts.JsxOpeningLikeElement): void => {
          for (const prop of opening.attributes.properties) {
            if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
            if (prop.name.text !== "else" && prop.name.text !== "fallback") continue;
            if (
              prop.initializer &&
              ts.isJsxExpression(prop.initializer) &&
              prop.initializer.expression
            ) {
              checkDialogNode(prop.initializer.expression);
            }
          }
        };

        const checkDialogNode = (target: ts.Node): void => {
          const cur = ts.isExpression(target) ? unwrapParens(target) : target;
          if (ts.isJsxFragment(cur)) {
            for (const nested of cur.children) checkDialogNode(nested);
            return;
          }
          if (ts.isJsxElement(cur)) {
            if (isTransparentDialogWrapper(cur.openingElement)) {
              checkDialogWrapperAttrs(cur.openingElement);
              for (const nested of cur.children) checkDialogNode(nested);
              return;
            }
            checkDialogOpening(cur.openingElement);
            return;
          }
          if (ts.isJsxSelfClosingElement(cur)) {
            if (isTransparentDialogWrapper(cur)) {
              checkDialogWrapperAttrs(cur);
              return;
            }
            checkDialogOpening(cur);
          }
        };

        for (const child of node.children) {
          checkDialogNode(child);
        }
      }
    }
    if (
      !isMobileWidthExempt &&
      ts.isJsxAttribute(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "showShortcutHints"
    ) {
      const isBareBoolean = !node.initializer;
      const isLiteralTrue =
        node.initializer !== undefined &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression !== undefined &&
        unwrapParens(node.initializer.expression).kind === ts.SyntaxKind.TrueKeyword;
      if (isBareBoolean || isLiteralTrue) {
        const { line, character } = sourceFile.getLineAndCharacterOfPosition(
          node.getStart(sourceFile),
        );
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
    if (
      !isMobileWidthExempt &&
      ts.isJsxAttribute(node) &&
      ts.isIdentifier(node.name) &&
      isClassLikeAttrName(node.name.text) &&
      node.initializer
    ) {
      const checkMinWidthNode = (target: ts.Node): void => {
        if (
          ts.isStringLiteralLike(target) ||
          ts.isTemplateHead(target) ||
          ts.isTemplateMiddle(target) ||
          ts.isTemplateTail(target)
        ) {
          const match = findOverwideMinWidthToken(target.text);
          if (match) {
            const guardedFromPhone = isGuardedFromPhone(target, WIDE_TIER_HELPERS);
            const guardedBeyondTablet =
              match.width <= TABLET_PORTRAIT_CONTENT_MAX_WIDTH_PX ||
              isGuardedFromPhone(target, DESKTOP_WIDE_TIER_HELPERS);
            if (!guardedFromPhone) {
              const { line, character } = sourceFile.getLineAndCharacterOfPosition(
                target.getStart(sourceFile),
              );
              violations.push({
                file: relPath,
                line: line + 1,
                column: character + 1,
                rule: "unguarded-min-width",
                detail: `${match.token} 超过手机内容可用宽度 ${MOBILE_CONTENT_MAX_WIDTH_PX}px，且未受响应条件保护（如 !isPhoneTier() / isTabletPortraitTier() / !isMobileTier()）`,
              });
            } else if (!guardedBeyondTablet) {
              const { line, character } = sourceFile.getLineAndCharacterOfPosition(
                target.getStart(sourceFile),
              );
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
        ts.forEachChild(target, checkMinWidthNode);
      };
      checkMinWidthNode(node.initializer);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isIdentifier(node.tagName) ? node.tagName.text : "";
      if (!isTestApp && inputNames.has(tag)) {
        const classAttr = getClassAttribute(node.attributes);
        const classTexts = classAttr ? resolveClassTextForCheck(classAttr, stringConsts) : [];
        const hasPlaceholderClass = classTexts.some((txt) =>
          tokenizeClassString(txt).some((t) => PLACEHOLDER_TEXT_TOKEN.test(t)),
        );
        if (!hasPlaceholderClass && !hasPlaceholderColorStyle(node.attributes)) {
          const { line, character } = sourceFile.getLineAndCharacterOfPosition(
            node.getStart(sourceFile),
          );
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
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
          if (prop.name.text !== "inputClass" && prop.name.text !== "searchInputClass") continue;
          const texts = resolveClassTextForCheck(prop, stringConsts);
          if (
            texts.length > 0 &&
            !texts.some((txt) =>
              tokenizeClassString(txt).some((t) => PLACEHOLDER_TEXT_TOKEN.test(t)),
            )
          ) {
            const { line, character } = sourceFile.getLineAndCharacterOfPosition(
              prop.getStart(sourceFile),
            );
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "input-placeholder-color",
              detail: `${prop.name.text} 缺少显式 placeholder:text-*（深色主题下会回退为暗黑灰默认色）`,
            });
          }
        }
      }
      if (!isTestApp && isViewFile && (buttonNames.has(tag) || inputNames.has(tag))) {
        const classAttr = getClassAttribute(node.attributes);
        if (classAttr) {
          const branches = resolveClassTextForCheck(classAttr, stringConsts).map(
            tokenizeClassString,
          );
          if (
            branches.some((tokens) => tokens.includes("h-8") && tokens.includes("rounded-[8px]"))
          ) {
            const { line, character } = sourceFile.getLineAndCharacterOfPosition(
              node.getStart(sourceFile),
            );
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
        const classAttr = getClassAttribute(node.attributes);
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
            const { line, character } = sourceFile.getLineAndCharacterOfPosition(
              node.getStart(sourceFile),
            );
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
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
          if (
            !prop.initializer ||
            !ts.isJsxExpression(prop.initializer) ||
            !prop.initializer.expression
          ) {
            continue;
          }
          const expr = unwrapParens(prop.initializer.expression);
          if (!ts.isNumericLiteral(expr)) continue;
          const val = Number(expr.text);
          if (prop.name.text === "headerHeight" && val !== REQUIRED_HEADER_HEIGHT) {
            const { line, character } = sourceFile.getLineAndCharacterOfPosition(
              prop.getStart(sourceFile),
            );
            violations.push({
              file: relPath,
              line: line + 1,
              column: character + 1,
              rule: "datatable-height-scale",
              detail: `<${tag}> headerHeight 须统一为 ${REQUIRED_HEADER_HEIGHT}（当前 ${val}）`,
            });
          }
          if (prop.name.text === "rowHeight" && DISALLOWED_ROW_HEIGHTS.has(val)) {
            const { line, character } = sourceFile.getLineAndCharacterOfPosition(
              prop.getStart(sourceFile),
            );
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
        const classAttr = getClassAttribute(node.attributes);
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
          if (!isTestApp && !isTouchExempt && !isGuardedByTouchHelper(classAttr)) {
            const resolvedBranches = resolveClassTextForCheck(classAttr, stringConsts).map(
              tokenizeClassString,
            );
            const sub48Token = resolvedBranches.flat().find((t) => SUB_48_HEIGHT_TOKEN.test(t));
            if (sub48Token) {
              const inDesktopOnlyBranch = isGuardedFromPhone(node, DESKTOP_WIDE_TIER_HELPERS);
              const inDialog = isInsideDialogContainer(node, appDialogNames, modalCardNames);
              if (inDialog && !inDesktopOnlyBranch) {
                const isSegmented = isInsideSegmentedContainer(node, stringConsts);
                const isPrimary =
                  !isSegmented &&
                  resolvedBranches.some((tokens) =>
                    tokens.some((t) => PRIMARY_ACTION_BG_TOKENS.has(t)),
                  );
                const inFooter = isInModalFooterRow(node, buttonNames, stringConsts);
                if (isPrimary || inFooter) {
                  const { line, character } = sourceFile.getLineAndCharacterOfPosition(
                    node.getStart(sourceFile),
                  );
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
              if (isFullWidth && isInsideTouchTrueBranch(node)) {
                const { line, character } = sourceFile.getLineAndCharacterOfPosition(
                  node.getStart(sourceFile),
                );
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
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  if (!isTestApp) {
    violations.push(...collectRenderCellUncachedViolations(relPath, sourceFile));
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
