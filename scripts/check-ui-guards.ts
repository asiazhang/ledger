#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "vue/compiler-sfc";
import { lineAt, maskComments, readDirEntries, walkTextFiles } from "./gate-primitives.ts";

export interface Violation {
  rule:
    | "overlay-import"
    | "ntabs-key"
    | "intl-number-format"
    | "storage-access"
    | "info-color-literal";
  file: string;
  line: number;
  detail: string;
}

export interface ParseFailure {
  file: string;
  message: string;
}

export interface GuardReport {
  fileCount: number;
  violations: Violation[];
  failures: ParseFailure[];
}

export const ALLOWED_NUMBER_FORMAT_ROOT = "packages/money/src/";

export const INFO_COLOR_LITERAL_ALLOWLIST: Readonly<Record<string, string>> = {
  "packages/theme/src/semantic-colors.ts":
    "refund 为交易类型独立语义色，亮色值与 info 同值属巧合（issue #2265 定性）",
  "packages/utils/src/category-chart.ts":
    "分类哈希色板第 12 槽定案值，改值即改既有分类配色（issue #2265）",
};

const INFO_COLOR_LITERAL_RE = /#2080f0(?![0-9a-f])|rgba?\(\s*32\s*,\s*128\s*,\s*240\s*(?=[,)])/gi;

export const ALLOWED_STORAGE_ROOTS: readonly string[] = [
  "packages/storage/src/",
  "packages/test-support/src/",
];

interface TemplateAstNode {
  type: number;
  tag?: string;
  props?: TemplateAstProp[];
  children?: unknown[];
  content?: TemplateAstExpression;
  loc?: { start?: { line?: number } };
}

interface TemplateAstExpression {
  content?: string;
  loc?: { start?: { line?: number } };
}

interface TemplateAstProp {
  type: number;
  name?: string;
  value?: { content?: string } | null;
  arg?: { content?: string } | null;
  exp?: TemplateAstExpression | null;
}

interface PropBinding {
  kind: "static" | "dynamic";
  value: string;
}

const NODE_ELEMENT = 1;
const NODE_INTERPOLATION = 5;
const PROP_ATTRIBUTE = 6;
const PROP_DIRECTIVE = 7;

const SHOW_DIRECTIVES: ReadonlySet<string> = new Set(["show", "show:lazy"]);
const NUMBER_FORMAT_RE = /\bIntl\s*\.\s*NumberFormat\b/g;
const NUMBER_FORMAT_BRACKET_RE = /\bIntl\s*\[\s*(['"`])NumberFormat\1\s*\]/g;
const NUMBER_FORMAT_DESTRUCTURE_RE = /\{([^}{]*)\}\s*=\s*(?:(?:globalThis|window)\s*\.\s*)?Intl\b/g;
const STORAGE_ACCESS_RE = /\b(?:localStorage|sessionStorage)\b/g;
const STORAGE_BRACKET_RE =
  /\b(?:globalThis|window)\s*\[\s*(['"`])(localStorage|sessionStorage)\1\s*\]/g;

export const ALLOWED_NAIVE_IMPORTS: Readonly<Record<string, string>> = {
  NModal: "packages/ui-kit/src/AppModal.vue",
  NDrawer: "packages/ui-kit/src/AppDrawer.vue",
  NDropdown: "packages/ui-kit/src/AppDropdown.vue",
  NPopconfirm: "packages/ui-kit/src/AppPopconfirm.vue",
  NPopover: "packages/ui-kit/src/AppPopover.vue",
  NSelect: "packages/ui-kit/src/AppSelect.vue",
  NTreeSelect: "packages/ui-kit/src/AppTreeSelect.vue",
  NDatePicker: "packages/ui-kit/src/AppDatePicker.vue",
  useDialog: "src/composables/useAppDialog.ts",
};

const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx", ".vue", ".js", ".jsx"]);
const NAIVE_UI_SPECIFIER = "['\"`]naive-ui(?:/[^'\"`\\n]*)?['\"`]";
const NAMED_NAIVE_IMPORT_RE = new RegExp(
  `\\b(?:import|export)\\s+(?!type\\b)\\{([^}{]*)\\}\\s+from\\s+${NAIVE_UI_SPECIFIER}`,
  "g",
);
const STAR_NAIVE_REEXPORT_RE = new RegExp(
  `\\bexport\\s+(?!type\\b)\\*(?:\\s+as\\s+[A-Za-z_$][\\w$]*)?\\s+from\\s+${NAIVE_UI_SPECIFIER}`,
  "g",
);
const NAMESPACE_NAIVE_IMPORT_RE = new RegExp(
  `\\bimport\\s+(?!type\\b)\\*\\s+as\\s+([A-Za-z_$][\\w$]*)\\s+from\\s+${NAIVE_UI_SPECIFIER}`,
  "g",
);
const DYNAMIC_NAIVE_IMPORT_RE = new RegExp(
  `\\{([^}{]*)\\}\\s*=\\s*(?:await\\s+)?(?:import|require)\\s*\\(\\s*${NAIVE_UI_SPECIFIER}\\s*\\)`,
  "g",
);
const DYNAMIC_NAIVE_THEN_RE = new RegExp(
  `(?<!typeof\\s+)\\bimport\\s*\\(\\s*${NAIVE_UI_SPECIFIER}\\s*\\)\\s*\\.\\s*then\\s*\\(\\s*(?:async\\s*)?\\(\\s*\\{([^}{]*)\\}`,
  "g",
);
const DYNAMIC_NAIVE_BINDING_RE = new RegExp(
  `\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:await\\s+)?(?:import|require)\\s*\\(\\s*${NAIVE_UI_SPECIFIER}\\s*\\)`,
  "g",
);
const DYNAMIC_NAIVE_CONCAT_RE =
  /(?<!typeof\s+)\b(?:import|require)\s*\(([^)]*['"`]naive-[^'"`\n)]*['"`][^)]*)\)/g;
const PLAIN_NAIVE_LITERAL_ARG_RE = new RegExp(`^\\s*${NAIVE_UI_SPECIFIER}\\s*$`);

export function isTestFile(rel: string): boolean {
  return rel.split("/").includes("__tests__") || /\.(test|spec)\.(?:[tj]sx?|vue)$/.test(rel);
}

export function collectFrontendSourceFiles(repoRoot: string): Array<{ abs: string; rel: string }> {
  const roots: string[] = [];
  const srcRoot = join(repoRoot, "src");
  if (existsSync(srcRoot)) roots.push(srcRoot);
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    for (const entry of readDirEntries(packagesDir)) {
      if (!entry.isDirectory) continue;
      const pkgSrc = join(packagesDir, entry.name, "src");
      if (existsSync(pkgSrc)) roots.push(pkgSrc);
    }
  }
  const files: Array<{ abs: string; rel: string }> = [];
  for (const root of roots) {
    for (const f of walkTextFiles(root, "", { extensions: SOURCE_EXTENSIONS })) {
      const rel = relative(repoRoot, f.abs).split("\\").join("/");
      if (!isTestFile(rel)) files.push({ abs: f.abs, rel });
    }
  }
  return files;
}

function checkForbiddenSpecifierList(
  rawList: string,
  listOffset: number,
  masked: string,
  rel: string,
  lineOffset: number,
  out: Violation[],
): void {
  let cursor = 0;
  for (const segment of rawList.split(",")) {
    const trimmed = segment.trim();
    if (trimmed !== "" && !/^type\s+/.test(trimmed)) {
      const rawLeft = trimmed.split(/\s+as\s+|\s*:\s*/)[0]?.trim() ?? "";
      const bracketMatch = /^\[\s*(['"`])([^'"`]+)\1\s*\]$/.exec(rawLeft);
      const symbol = bracketMatch ? (bracketMatch[2] ?? "") : rawLeft;
      const allowedHost = ALLOWED_NAIVE_IMPORTS[symbol];
      if (allowedHost !== undefined && rel !== allowedHost) {
        const innerIdx = segment.indexOf(symbol);
        const absOffset = listOffset + cursor + Math.max(0, innerIdx);
        out.push({
          rule: "overlay-import",
          file: rel,
          line: lineOffset + lineAt(masked, absOffset) - 1,
          detail: `禁止直接导入 ${symbol}，仅允许在 ${allowedHost} 内封装后消费`,
        });
      }
    }
    cursor += segment.length + 1;
  }
}

function collectBindingAliases(masked: string, seeds: ReadonlySet<string>): Set<string> {
  const aliases = new Set(seeds);
  for (const alias of aliases) {
    const re = new RegExp(
      `\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${alias}\\b(?!\\s*\\.)`,
      "g",
    );
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked)) !== null) {
      const next = m[1];
      if (next && !aliases.has(next)) aliases.add(next);
    }
  }
  return aliases;
}

export function checkOverlayImports(
  scriptSource: string,
  rel: string,
  lineOffset = 1,
): Violation[] {
  const masked = maskComments(scriptSource);
  const violations: Violation[] = [];

  for (const re of [NAMED_NAIVE_IMPORT_RE, DYNAMIC_NAIVE_IMPORT_RE, DYNAMIC_NAIVE_THEN_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(masked)) !== null) {
      const list = match[1] ?? "";
      const listOffset = match.index + match[0].indexOf(list);
      checkForbiddenSpecifierList(list, listOffset, masked, rel, lineOffset, violations);
    }
  }

  STAR_NAIVE_REEXPORT_RE.lastIndex = 0;
  let starMatch: RegExpExecArray | null;
  while ((starMatch = STAR_NAIVE_REEXPORT_RE.exec(masked)) !== null) {
    violations.push({
      rule: "overlay-import",
      file: rel,
      line: lineOffset + lineAt(masked, starMatch.index) - 1,
      detail: "禁止从 naive-ui 进行 export * 全量再导出，避免绕过受管弹层/选择器封装边界",
    });
  }

  DYNAMIC_NAIVE_CONCAT_RE.lastIndex = 0;
  let concatMatch: RegExpExecArray | null;
  while ((concatMatch = DYNAMIC_NAIVE_CONCAT_RE.exec(masked)) !== null) {
    const arg = concatMatch[1] ?? "";
    if (PLAIN_NAIVE_LITERAL_ARG_RE.test(arg)) continue;
    violations.push({
      rule: "overlay-import",
      file: rel,
      line: lineOffset + lineAt(masked, concatMatch.index) - 1,
      detail: "禁止动态拼接或插值导入 naive-ui，受管符号边界须可静态分析",
    });
  }

  const forbiddenNames = Object.keys(ALLOWED_NAIVE_IMPORTS);
  const bindingSeeds = new Set<string>();
  for (const re of [NAMESPACE_NAIVE_IMPORT_RE, DYNAMIC_NAIVE_BINDING_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(masked)) !== null) {
      if (match[1]) bindingSeeds.add(match[1]);
    }
  }

  const bindings = collectBindingAliases(masked, bindingSeeds);
  for (const nsName of bindings) {
    const dotRe = new RegExp(`\\b${nsName}\\s*\\.\\s*(${forbiddenNames.join("|")})\\b`, "g");
    let dotMatch: RegExpExecArray | null;
    while ((dotMatch = dotRe.exec(masked)) !== null) {
      const symbol = dotMatch[1] ?? "";
      const allowedHost = ALLOWED_NAIVE_IMPORTS[symbol];
      if (allowedHost !== undefined && rel !== allowedHost) {
        violations.push({
          rule: "overlay-import",
          file: rel,
          line: lineOffset + lineAt(masked, dotMatch.index) - 1,
          detail: `禁止经命名空间直接访问 ${symbol}，仅允许在 ${allowedHost} 内封装后消费`,
        });
      }
    }
    const bracketRe = new RegExp(
      `\\b${nsName}\\s*\\[\\s*(['"\`])(${forbiddenNames.join("|")})\\1\\s*\\]`,
      "g",
    );
    let bracketMatch: RegExpExecArray | null;
    while ((bracketMatch = bracketRe.exec(masked)) !== null) {
      const symbol = bracketMatch[2] ?? "";
      const allowedHost = ALLOWED_NAIVE_IMPORTS[symbol];
      if (allowedHost !== undefined && rel !== allowedHost) {
        violations.push({
          rule: "overlay-import",
          file: rel,
          line: lineOffset + lineAt(masked, bracketMatch.index) - 1,
          detail: `禁止经命名空间下标访问 ${symbol}，仅允许在 ${allowedHost} 内封装后消费`,
        });
      }
    }
    const destructureRe = new RegExp(`\\{([^}{]*)\\}\\s*=\\s*${nsName}\\b`, "g");
    let destMatch: RegExpExecArray | null;
    while ((destMatch = destructureRe.exec(masked)) !== null) {
      const list = destMatch[1] ?? "";
      const listOffset = destMatch.index + destMatch[0].indexOf(list);
      checkForbiddenSpecifierList(list, listOffset, masked, rel, lineOffset, violations);
    }
  }

  return violations;
}

function normalizeTemplateIdent(name: string): string {
  return name.replace(/-/g, "").toLowerCase();
}

function unwrapStringLiteral(expr: string): string | null {
  const trimmed = expr.trim();
  if (trimmed.length < 2) return null;
  const quote = trimmed[0];
  if (quote !== "'" && quote !== '"' && quote !== "`") return null;
  if (trimmed[trimmed.length - 1] !== quote) return null;
  const inner = trimmed.slice(1, -1);
  if (quote === "`" && inner.includes("${")) return null;
  if (inner.includes(quote) && !inner.includes(`\\${quote}`)) return null;
  return inner;
}

function readPropBinding(props: TemplateAstProp[], targetProp: string): PropBinding | null {
  const normalizedTarget = normalizeTemplateIdent(targetProp);
  for (const prop of props) {
    if (
      prop.type === PROP_ATTRIBUTE &&
      normalizeTemplateIdent(prop.name ?? "") === normalizedTarget
    ) {
      return { kind: "static", value: prop.value?.content ?? "" };
    }
    if (
      prop.type === PROP_DIRECTIVE &&
      prop.name === "bind" &&
      normalizeTemplateIdent(prop.arg?.content ?? "") === normalizedTarget
    ) {
      const rawExpr = (prop.exp?.content ?? "").trim();
      const literal = unwrapStringLiteral(rawExpr);
      if (literal !== null) return { kind: "static", value: literal };
      return { kind: "dynamic", value: rawExpr.replace(/\s+/g, " ") };
    }
  }
  return null;
}

function hasShowDirective(props: TemplateAstProp[]): boolean {
  const binding = readPropBinding(props, "display-directive");
  return binding !== null && binding.kind === "static" && SHOW_DIRECTIVES.has(binding.value);
}

function bindingsMatch(a: PropBinding, b: PropBinding): boolean {
  return a.kind === b.kind && a.value === b.value && a.value !== "";
}

function collectDirectTabPanes(node: TemplateAstNode, out: TemplateAstNode[]): void {
  for (const rawChild of node.children ?? []) {
    const child = rawChild as TemplateAstNode;
    if (child.type !== NODE_ELEMENT) continue;
    const tag = normalizeTemplateIdent(child.tag ?? "");
    if (tag === "ntabs") continue;
    if (tag === "ntabpane") out.push(child);
    collectDirectTabPanes(child, out);
  }
}

export function checkTabKeys(templateAst: unknown, rel: string): Violation[] {
  const violations: Violation[] = [];

  const visit = (raw: unknown): void => {
    const node = raw as TemplateAstNode;
    if (node.type !== NODE_ELEMENT) return;
    if (normalizeTemplateIdent(node.tag ?? "") === "ntabs") {
      const panes: TemplateAstNode[] = [];
      collectDirectTabPanes(node, panes);
      const needsKeys =
        hasShowDirective(node.props ?? []) ||
        panes.some((pane) => hasShowDirective(pane.props ?? []));
      if (needsKeys) {
        for (const pane of panes) {
          const props = pane.props ?? [];
          const keyBinding = readPropBinding(props, "key");
          const nameBinding = readPropBinding(props, "name");
          const line = pane.loc?.start?.line ?? 0;
          if (!keyBinding || !nameBinding || !bindingsMatch(keyBinding, nameBinding)) {
            violations.push({
              rule: "ntabs-key",
              file: rel,
              line,
              detail:
                'NTabs/NTabPane 使用 display-directive="show" / "show:lazy" 时，每个 NTabPane 须显式声明与 name/:name 一致的 key/:key',
            });
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child);
  };

  const root = templateAst as TemplateAstNode;
  for (const child of root.children ?? []) visit(child);
  return violations;
}

function maskPlainStrings(source: string): string {
  const masked = maskComments(source);
  const out = masked.split("");
  const n = masked.length;
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== "\n") out[k] = " ";
  };
  const scanQuoted = (start: number, quote: string): number => {
    let j = start + 1;
    while (j < n) {
      if (masked[j] === "\\") j += 2;
      else if (masked[j] === quote) {
        j++;
        break;
      } else j++;
    }
    blank(start, j);
    return j;
  };
  const scanTemplate = (start: number): number => {
    blank(start, start + 1);
    let j = start + 1;
    while (j < n) {
      const ch = masked[j];
      if (ch === "\\") {
        blank(j, Math.min(j + 2, n));
        j += 2;
      } else if (ch === "$" && masked[j + 1] === "{") {
        blank(j, j + 2);
        j = scanBraceBlock(j + 2);
      } else if (ch === "`") {
        blank(j, j + 1);
        return j + 1;
      } else {
        blank(j, j + 1);
        j++;
      }
    }
    return j;
  };
  const scanBraceBlock = (start: number): number => {
    let j = start;
    let depth = 1;
    while (j < n && depth > 0) {
      const ch = masked[j];
      if (ch === "'" || ch === '"') {
        j = scanQuoted(j, ch);
      } else if (ch === "`") {
        j = scanTemplate(j);
      } else if (ch === "{") {
        depth++;
        j++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          blank(j, j + 1);
          return j + 1;
        }
        j++;
      } else {
        j++;
      }
    }
    return j;
  };
  let i = 0;
  while (i < n) {
    const ch = masked[i];
    if (ch === "'" || ch === '"') {
      i = scanQuoted(i, ch);
    } else if (ch === "`") {
      i = scanTemplate(i);
    } else {
      i++;
    }
  }
  return out.join("");
}

function collectTemplateExpressions(
  templateAst: unknown,
): Array<{ content: string; line: number }> {
  const expressions: Array<{ content: string; line: number }> = [];
  const visit = (raw: unknown): void => {
    const node = raw as TemplateAstNode;
    if (node.type === NODE_INTERPOLATION && node.content?.content) {
      expressions.push({
        content: node.content.content,
        line: node.content.loc?.start?.line ?? node.loc?.start?.line ?? 1,
      });
      return;
    }
    if (node.type !== NODE_ELEMENT) return;
    for (const prop of node.props ?? []) {
      if (prop.type === PROP_DIRECTIVE && prop.exp?.content) {
        expressions.push({
          content: prop.exp.content,
          line: prop.exp.loc?.start?.line ?? node.loc?.start?.line ?? 1,
        });
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  const root = templateAst as TemplateAstNode;
  for (const child of root.children ?? []) visit(child);
  return expressions;
}

function scanMaskedPattern(
  scriptSource: string,
  pattern: RegExp,
  rule: Violation["rule"],
  rel: string,
  lineOffset: number,
  buildDetail: (match: RegExpExecArray) => string,
): Violation[] {
  const masked = maskPlainStrings(scriptSource);
  const violations: Violation[] = [];
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked)) !== null) {
    violations.push({
      rule,
      file: rel,
      line: lineOffset + lineAt(masked, match.index) - 1,
      detail: buildDetail(match),
    });
  }
  return violations;
}

export function checkNumberFormat(scriptSource: string, rel: string, lineOffset = 1): Violation[] {
  if (rel.startsWith(ALLOWED_NUMBER_FORMAT_ROOT)) return [];
  const detail = `禁止在 ${ALLOWED_NUMBER_FORMAT_ROOT} 外构造 Intl.NumberFormat，金额与数字格式化统一走 @ledger/money`;
  const violations = scanMaskedPattern(
    scriptSource,
    NUMBER_FORMAT_RE,
    "intl-number-format",
    rel,
    lineOffset,
    () => detail,
  );
  const masked = maskComments(scriptSource);
  const codeOnly = maskPlainStrings(scriptSource);
  NUMBER_FORMAT_BRACKET_RE.lastIndex = 0;
  let bracketMatch: RegExpExecArray | null;
  while ((bracketMatch = NUMBER_FORMAT_BRACKET_RE.exec(masked)) !== null) {
    if (codeOnly.slice(bracketMatch.index, bracketMatch.index + 4) !== "Intl") continue;
    violations.push({
      rule: "intl-number-format",
      file: rel,
      line: lineOffset + lineAt(masked, bracketMatch.index) - 1,
      detail,
    });
  }
  NUMBER_FORMAT_DESTRUCTURE_RE.lastIndex = 0;
  let destMatch: RegExpExecArray | null;
  while ((destMatch = NUMBER_FORMAT_DESTRUCTURE_RE.exec(masked)) !== null) {
    if (codeOnly[destMatch.index] !== "{") continue;
    const list = destMatch[1] ?? "";
    const listOffset = destMatch.index + destMatch[0].indexOf(list);
    let cursor = 0;
    for (const segment of list.split(",")) {
      const trimmed = segment.trim();
      const rawLeft = trimmed.split(/\s*:\s*/)[0]?.trim() ?? "";
      const bracketKey = /^\[\s*(['"`])([^'"`]+)\1\s*\]$/.exec(rawLeft);
      const key = bracketKey ? (bracketKey[2] ?? "") : rawLeft;
      if (key === "NumberFormat") {
        violations.push({
          rule: "intl-number-format",
          file: rel,
          line: lineOffset + lineAt(masked, listOffset + cursor) - 1,
          detail,
        });
      }
      cursor += segment.length + 1;
    }
  }
  return violations;
}

export function checkStorageAccess(scriptSource: string, rel: string, lineOffset = 1): Violation[] {
  if (ALLOWED_STORAGE_ROOTS.some((root) => rel.startsWith(root))) return [];
  const violations = scanMaskedPattern(
    scriptSource,
    STORAGE_ACCESS_RE,
    "storage-access",
    rel,
    lineOffset,
    (m) =>
      `禁止在 ${ALLOWED_STORAGE_ROOTS.join(" / ")} 外直接访问 ${m[0]}，设备本地存储统一走 @ledger/storage`,
  );
  const masked = maskComments(scriptSource);
  const codeOnly = maskPlainStrings(scriptSource);
  STORAGE_BRACKET_RE.lastIndex = 0;
  let bracketMatch: RegExpExecArray | null;
  while ((bracketMatch = STORAGE_BRACKET_RE.exec(masked)) !== null) {
    if (codeOnly[bracketMatch.index] === " ") continue;
    violations.push({
      rule: "storage-access",
      file: rel,
      line: lineOffset + lineAt(masked, bracketMatch.index) - 1,
      detail: `禁止在 ${ALLOWED_STORAGE_ROOTS.join(" / ")} 外直接访问 ${bracketMatch[2]}，设备本地存储统一走 @ledger/storage`,
    });
  }
  return violations;
}

export function checkInfoColorLiteral(
  scriptSource: string,
  rel: string,
  lineOffset = 1,
): Violation[] {
  if (rel in INFO_COLOR_LITERAL_ALLOWLIST) return [];
  const masked = maskComments(scriptSource);
  const violations: Violation[] = [];
  INFO_COLOR_LITERAL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INFO_COLOR_LITERAL_RE.exec(masked)) !== null) {
    violations.push({
      rule: "info-color-literal",
      file: rel,
      line: lineOffset + lineAt(masked, match.index) - 1,
      detail: `禁止 info 色字面量 ${match[0]}，请从 INFO_COLOR_FALLBACK / var(--n-info-color) 派生；独立语义色值在 INFO_COLOR_LITERAL_ALLOWLIST 登记豁免（issue #2265）`,
    });
  }
  return violations;
}

const SCRIPT_SECTION_CHECKS = [
  checkOverlayImports,
  checkNumberFormat,
  checkStorageAccess,
  checkInfoColorLiteral,
] as const;

function checkScriptSection(source: string, rel: string, lineOffset = 1): Violation[] {
  return SCRIPT_SECTION_CHECKS.flatMap((check) => check(source, rel, lineOffset));
}

export function checkUiGuards(repoRoot: string): GuardReport {
  const files = collectFrontendSourceFiles(repoRoot);
  const violations: Violation[] = [];
  const failures: ParseFailure[] = [];

  for (const file of files) {
    const source = readFileSync(file.abs, "utf8");
    if (file.rel.endsWith(".vue")) {
      const { descriptor, errors } = parse(source, { filename: file.abs });
      if (errors.length > 0) {
        failures.push({ file: file.rel, message: errors.map((e) => e.message).join("; ") });
        continue;
      }
      if (descriptor.script) {
        violations.push(
          ...checkScriptSection(
            descriptor.script.content,
            file.rel,
            descriptor.script.loc.start.line,
          ),
        );
      }
      if (descriptor.scriptSetup) {
        violations.push(
          ...checkScriptSection(
            descriptor.scriptSetup.content,
            file.rel,
            descriptor.scriptSetup.loc.start.line,
          ),
        );
      }
      if (descriptor.template) {
        violations.push(...checkTabKeys(descriptor.template.ast, file.rel));
        for (const expr of collectTemplateExpressions(descriptor.template.ast)) {
          violations.push(
            ...checkNumberFormat(expr.content, file.rel, expr.line),
            ...checkStorageAccess(expr.content, file.rel, expr.line),
          );
        }
      }
    } else {
      violations.push(...checkScriptSection(source, file.rel));
    }
  }

  return { fileCount: files.length, violations, failures };
}

function main(): void {
  const repoRoot = process.argv[2] ?? join(fileURLToPath(import.meta.url), "..", "..");
  const report = checkUiGuards(repoRoot);

  if (report.fileCount === 0) {
    console.error("✗ 前端 UI 与收口守门：扫描面为空——拒绝以空集假绿通过");
    process.exit(1);
  }

  if (report.failures.length === 0 && report.violations.length === 0) {
    console.log(
      `✅ 前端 UI 与收口守门：${report.fileCount} 个非测试源文件检查通过——弹层封装 / NTabs key / Intl.NumberFormat / Storage / info 色字面量零违例（issue #2232、#2265）`,
    );
    return;
  }

  for (const f of report.failures) {
    console.error(`✗ SFC 解析失败：${f.file} — ${f.message}`);
  }
  for (const v of report.violations) {
    console.error(`✗ ${v.file}:${v.line} [${v.rule}] — ${v.detail}`);
  }
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
