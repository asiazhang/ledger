#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  lineAt,
  maskComments,
  readDirEntries,
  walkTextFiles,
  type WalkedFile,
} from "./gate-primitives.ts";

export interface PackageEntry {
  name: string;
  dir: string;
  deps: readonly string[];
  testSupport?: boolean;
  note: string;
}

export const PACKAGES: readonly PackageEntry[] = [
  {
    name: "@ledger/types",
    dir: "packages/types",
    deps: [],
    note: "纯类型包（issue #1150）：零依赖叶子，方向表恒空——类型层不依赖任何包",
  },
  {
    name: "@ledger/i18n",
    dir: "packages/i18n",
    deps: [],
    note: "界面语言文案包（issue #1151 / ADR-0049）：locales JSON 资源单一来源，零依赖叶子",
  },
  {
    name: "@ledger/theme",
    dir: "packages/theme",
    deps: ["@ledger/types"],
    note: "主题语义色与对比度纯函数包（issue #1154）：@ledger 范围内只依赖 @ledger/types",
  },
  {
    name: "@ledger/utils",
    dir: "packages/utils",
    deps: ["@ledger/types"],
    note: "纯函数通用工具包（issue #1314）：日期/拼音过滤/字段校验等零 Vue 依赖函数",
  },
];

const MEMBER_DIR_GLOB = "packages/*";

export const NSH_UI_SRC_DIRS: readonly string[] = [
  "apps/nsh-ui/src/cross-book",
  "apps/nsh-ui/src/savings-goal",
  "apps/nsh-ui/src/investment",
  "apps/nsh-ui/src/views/physical-asset",
  "apps/nsh-ui/src/views/item",
  "apps/nsh-ui/src/views/loan",
  "apps/nsh-ui/src/views/policy",
  "apps/nsh-ui/src/views/transaction",
  "apps/nsh-ui/src/views/accounts",
];

const NSH_UI_SRC_KEBAB_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const PACKAGE_NAME_PREFIX = "@ledger/";

const FROM_SPECIFIER_PATTERN = /\bfrom\s*(['"`])([^'"`]+)\1/g;
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g;
const ANY_DYNAMIC_IMPORT_PATTERN = /(?<!\.)\bimport\s*\(/g;
const REQUIRE_PATTERN = /(?<!\.)\brequire\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g;
const SIDE_EFFECT_IMPORT_PATTERN = /\bimport\s+(['"`])([^'"`]+)\1/g;

const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx", ".vue"]);

export interface ImportHit {
  line: number;
  text: string;
  specifier: string;
  dynamicUnresolvable?: boolean;
}

function isSafeRelativeTemplate(specifier: string): boolean {
  if (!specifier.startsWith("./")) return false;
  return !specifier.split("/").includes("..");
}

function findMatchingParen(source: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      i++;
      while (i < source.length) {
        if (source[i] === "\\") i += 2;
        else if (source[i] === ch) break;
        else i++;
      }
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function scanImportSpecifiers(text: string): ImportHit[] {
  const masked = maskComments(text);
  const rawLines = text.split("\n");
  const hits: ImportHit[] = [];
  const pushHit = (index: number, specifier: string, dynamicUnresolvable = false): void => {
    const line = lineAt(masked, index);
    hits.push({
      line,
      text: (rawLines[line - 1] ?? "").trim(),
      specifier,
      ...(dynamicUnresolvable ? { dynamicUnresolvable: true } : {}),
    });
  };
  for (const m of masked.matchAll(FROM_SPECIFIER_PATTERN)) {
    pushHit(m.index ?? 0, m[2] ?? "");
  }
  for (const m of masked.matchAll(SIDE_EFFECT_IMPORT_PATTERN)) {
    pushHit(m.index ?? 0, m[2] ?? "");
  }
  for (const m of masked.matchAll(REQUIRE_PATTERN)) {
    const quote = m[1];
    const spec = m[2] ?? "";
    if (quote === "`" && spec.includes("${")) {
      if (!isSafeRelativeTemplate(spec)) pushHit(m.index ?? 0, spec, true);
    } else {
      pushHit(m.index ?? 0, spec);
    }
  }
  const literalDynamicPositions = new Set<number>();
  for (const m of masked.matchAll(DYNAMIC_IMPORT_PATTERN)) {
    const idx = m.index ?? 0;
    literalDynamicPositions.add(idx);
    const quote = m[1];
    const spec = m[2] ?? "";
    if (quote === "`" && spec.includes("${")) {
      if (!isSafeRelativeTemplate(spec)) pushHit(idx, spec, true);
    } else {
      pushHit(idx, spec);
    }
  }
  for (const m of masked.matchAll(ANY_DYNAMIC_IMPORT_PATTERN)) {
    const idx = m.index ?? 0;
    if (literalDynamicPositions.has(idx)) continue;
    const openIdx = idx + m[0].length - 1;
    const closeIdx = findMatchingParen(masked, openIdx);
    const rawArg = masked.slice(openIdx + 1, closeIdx === -1 ? masked.length : closeIdx).trim();
    pushHit(idx, rawArg, true);
  }
  hits.sort((a, b) => a.line - b.line);
  return hits;
}

function parseLedgerSpecifier(specifier: string): { name: string; subpath?: string } | null {
  const m = /^@ledger\/([^/]+)(?:\/(.*))?$/.exec(specifier);
  if (!m) return null;
  return { name: `${PACKAGE_NAME_PREFIX}${m[1]}`, subpath: m[2] };
}

function collectSourceFiles(dir: string, relBase: string): WalkedFile[] {
  if (!existsSync(dir)) return [];
  return walkTextFiles(dir, relBase, { extensions: SOURCE_EXTENSIONS });
}

function exportsExposeSubpath(exportsField: unknown, subpath: string): boolean {
  if (typeof exportsField === "string") return false;
  if (exportsField === null || typeof exportsField !== "object") return false;
  const keys = Object.keys(exportsField);
  if (keys.includes(`./${subpath}`)) return true;
  return keys.includes("./*");
}

function loadFixtureManifest(path: string): PackageEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    console.error(`✗ 夹具登记表不可解析（${path}）：${String(err)}`);
    process.exit(1);
  }
  if (!Array.isArray(parsed)) {
    console.error(`✗ 夹具登记表须为 JSON 数组：${path}`);
    process.exit(1);
  }
  return parsed as PackageEntry[];
}

function workspaceDeclaresPackagesGlob(yamlText: string): boolean {
  return /(?:^|\n)packages:[^\n]*\n(?:\s*#[^\n]*\n)*\s*-\s*['"]?packages\/\*['"]?\s*(?:\n|$)/.test(
    yamlText,
  );
}

const DEP_KINDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

function checkMemberRegistration(
  repoRoot: string,
  registry: readonly PackageEntry[],
  problems: string[],
): void {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    problems.push(
      `✗ 成员登记：packages/ 目录不存在——workspace 骨架（${MEMBER_DIR_GLOB}）须有成员目录（可为空，issue #1149）`,
    );
    return;
  }
  const onDisk = readDirEntries(packagesDir)
    .filter((e) => e.isDirectory)
    .map((e) => `packages/${e.name}`);
  for (const dir of onDisk) {
    if (!registry.some((p) => p.dir === dir)) {
      problems.push(
        `✗ 成员登记：${dir} 未登记 PACKAGES\n` +
          `    新增前端子包后须在 scripts/check-frontend-structure.ts 的 PACKAGES 追加一行` +
          `（包名 + 方向表 deps + 注释），否则边界知识分裂、依赖方向失守（issue #1149 规则①）`,
      );
    }
  }
  for (const pkg of registry) {
    if (!onDisk.includes(pkg.dir)) {
      problems.push(`✗ 成员登记：PACKAGES 登记的成员目录不存在：${pkg.dir}（清单漂移 fail loud）`);
    }
  }
}

function checkNshUiSrcDirs(repoRoot: string, problems: string[]): void {
  for (const dir of NSH_UI_SRC_DIRS) {
    if (!existsSync(join(repoRoot, dir))) {
      problems.push(
        `✗ src 目录登记：登记目录不存在：${dir}（目录改名/漂移后规则静默失效，须同步 NSH_UI_SRC_DIRS，issue #2733）`,
      );
    }
  }
  for (const parent of ["apps/nsh-ui/src", "apps/nsh-ui/src/views"]) {
    const parentAbs = join(repoRoot, parent);
    if (!existsSync(parentAbs)) continue;
    for (const entry of readDirEntries(parentAbs)) {
      if (!entry.isDirectory) continue;
      if (NSH_UI_SRC_KEBAB_PATTERN.test(entry.name)) continue;
      problems.push(
        `✗ src 目录命名：${parent}/${entry.name} 非 kebab-case（目录名须为小写字母数字连字符段，issue #2733）`,
      );
    }
  }
}

function checkDependencyDirection(
  repoRoot: string,
  registry: readonly PackageEntry[],
  problems: string[],
): void {
  for (const pkg of registry) {
    const manifestPath = join(repoRoot, pkg.dir, "package.json");
    if (!existsSync(manifestPath)) {
      problems.push(`✗ 包依赖方向：${pkg.dir}/package.json 不存在（${pkg.name}，${pkg.note}）`);
      continue;
    }
    let manifest: {
      name?: unknown;
      dependencies?: unknown;
      devDependencies?: unknown;
      optionalDependencies?: unknown;
      peerDependencies?: unknown;
      exports?: unknown;
    };
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (err) {
      problems.push(`✗ 包依赖方向：${pkg.dir}/package.json 不可解析：${String(err)}`);
      continue;
    }
    if (manifest.name !== pkg.name) {
      problems.push(
        `✗ 成员登记：PACKAGES 登记名 ${pkg.name} 与包清单 name ${String(manifest.name)} 不一致（${pkg.dir}）`,
      );
    }
    for (const kind of DEP_KINDS) {
      const deps = manifest[kind];
      if (deps === null || typeof deps !== "object") continue;
      for (const depName of Object.keys(deps as Record<string, unknown>)) {
        if (!depName.startsWith(PACKAGE_NAME_PREFIX)) continue;
        const target = registry.find((p) => p.name === depName);
        if (!target) {
          problems.push(
            `✗ 包依赖方向：${pkg.name}（${pkg.dir}）${kind} 依赖未登记包 ${depName}\n` +
              `    新包须先在 scripts/check-frontend-structure.ts 的 PACKAGES 登记（issue #1149 规则②）`,
          );
          continue;
        }
        if (!pkg.deps.includes(depName)) {
          problems.push(
            `✗ 包依赖方向：${pkg.name}（${pkg.dir}）${kind} 依赖 ${depName}，不在其方向表内\n` +
              `    方向表（PACKAGES[${pkg.name}].deps）随包抽取逐票补充；确属合法依赖时在方向表追加该边（issue #1149 规则②）`,
          );
        }
      }
    }
  }
}

function checkDependencyConsumption(
  repoRoot: string,
  registry: readonly PackageEntry[],
  problems: string[],
): void {
  const registeredNames = new Set(registry.map((p) => p.name));
  for (const pkg of registry) {
    const pkgRoot = join(repoRoot, pkg.dir);
    if (!existsSync(pkgRoot)) continue;
    const manifest = tryReadManifest(join(pkgRoot, "package.json"));
    if (!manifest) continue;
    const declared = new Set<string>();
    for (const kind of DEP_KINDS) {
      const deps = manifest[kind];
      if (deps === null || typeof deps !== "object") continue;
      for (const depName of Object.keys(deps as Record<string, unknown>)) {
        if (depName.startsWith(PACKAGE_NAME_PREFIX)) declared.add(depName);
      }
    }
    const consumed = new Map<string, { rel: string; line: number; text: string }>();
    for (const f of collectSourceFiles(pkgRoot, pkg.dir)) {
      for (const hit of scanImportSpecifiers(readFileSync(f.abs, "utf8"))) {
        const name = parseLedgerSpecifier(hit.specifier)?.name;
        if (!name || name === pkg.name || !registeredNames.has(name)) continue;
        if (!consumed.has(name)) {
          consumed.set(name, { rel: f.rel, line: hit.line, text: hit.text });
        }
      }
    }
    for (const [name, hit] of consumed) {
      if (declared.has(name)) continue;
      problems.push(
        `✗ 包依赖方向（消费方声明边）：${pkg.name}（${pkg.dir}）包内源码 import ${name}，` +
          `但 package.json 四类依赖均未声明\n` +
          `    ${hit.rel}:${hit.line} ${hit.text}\n` +
          `    幽灵 import 可借 workspace 根 node_modules 符号链接解析，方向表被静默绕过；` +
          `生产代码消费补 dependencies，仅测试代码消费补 devDependencies（issue #1470 规则②）`,
      );
    }
    for (const depName of pkg.deps) {
      if (consumed.has(depName)) continue;
      problems.push(
        `✗ 包依赖方向（反向核对）：${pkg.name}（${pkg.dir}）方向表登记 ${depName}，` +
          `包内源码未实际消费该边\n` +
          `    方向表（PACKAGES[${pkg.name}].deps）与实际 import 全等，两向都可证伪（issue #1470 规则②）：` +
          (registeredNames.has(depName)
            ? `该边确已废弃时从方向表删除，消费被误删时补回源码 import`
            : `${depName} 还不是已登记包，核对登记名拼写或先在 PACKAGES 登记该包`),
      );
    }
  }
}

function checkImportShapes(
  repoRoot: string,
  registry: readonly PackageEntry[],
  problems: string[],
): void {
  for (const pkg of registry) {
    const pkgRoot = join(repoRoot, pkg.dir);
    const files = collectSourceFiles(pkgRoot, pkg.dir);
    for (const f of files) {
      const source = readFileSync(f.abs, "utf8");
      for (const hit of scanImportSpecifiers(source)) {
        if (hit.dynamicUnresolvable) {
          problems.push(
            `✗ 跨包引用形态：${f.rel}:${hit.line} 存在不可静态解析的动态 import（${hit.specifier}）\n` +
              `    ${hit.text}\n` +
              `    动态拼接、模板插值（非包内 ./ 且无 ..）或变量 import 无法做依赖边界分析，请改为静态字面量路径（issue #1149 规则③）`,
          );
          continue;
        }
        const spec = hit.specifier;
        if (spec.startsWith("@/")) {
          problems.push(
            `✗ 跨包引用形态：${f.rel}:${hit.line} 使用 @/ 别名（${spec}）\n` +
              `    ${hit.text}\n` +
              `    @/ 指向根 src，从包内使用必然穿越包边界；跨包引用只能走包名 @ledger/*，` +
              `包内引用走相对路径（issue #1149 规则③）`,
          );
          continue;
        }
        if (spec.startsWith(".")) {
          const resolved = resolve(dirname(f.abs), spec);
          const relToPkg = relative(pkgRoot, resolved);
          if (relToPkg.startsWith("..") || relToPkg === "") {
            problems.push(
              `✗ 跨包引用形态：${f.rel}:${hit.line} 相对路径穿越包边界（${spec}）\n` +
                `    ${hit.text}\n` +
                `    解析落点 ${relToPkg} 越出 ${pkg.dir}；跨包引用只能走包名 @ledger/*（issue #1149 规则③）`,
            );
          }
          continue;
        }
        if (spec.startsWith(PACKAGE_NAME_PREFIX)) {
          const parsed = parseLedgerSpecifier(spec);
          if (!parsed) {
            problems.push(
              `✗ 跨包引用形态：${f.rel}:${hit.line} 非法包名形态（${spec}）（issue #1149 规则③）`,
            );
            continue;
          }
          const { name, subpath } = parsed;
          const target = registry.find((p) => p.name === name);
          if (!target) {
            problems.push(
              `✗ 跨包引用形态：${f.rel}:${hit.line} 引用未登记包 ${spec}\n` +
                `    新包须先在 PACKAGES 登记（issue #1149 规则②/③）`,
            );
            continue;
          }
          if (subpath === undefined) continue;
          const targetManifestPath = join(repoRoot, target.dir, "package.json");
          if (!existsSync(targetManifestPath)) {
            problems.push(
              `✗ 深导入禁令：${f.rel}:${hit.line} 深导入 ${spec}——目标包 package.json 不存在（${target.dir}）`,
            );
            continue;
          }
          let targetManifest: { exports?: unknown };
          try {
            targetManifest = JSON.parse(readFileSync(targetManifestPath, "utf8"));
          } catch (err) {
            problems.push(
              `✗ 深导入禁令：${f.rel}:${hit.line} 目标包清单不可解析：${target.dir}/package.json（${String(err)}）`,
            );
            continue;
          }
          if (!exportsExposeSubpath(targetManifest.exports, subpath)) {
            problems.push(
              `✗ 深导入禁令：${f.rel}:${hit.line} 深导入 ${spec} 未命中目标包 exports 入口\n` +
                `    ${hit.text}\n` +
                `    跨包引用必须命中目标包 package.json exports 的对应入口（精确键 ./${subpath} ` +
                `或 ./* 通配）；补导出入口或经包名整引（issue #1149 规则④）`,
            );
          }
        }
      }
    }
  }
}

function tryReadManifest(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function checkTestSupportPurity(
  repoRoot: string,
  registry: readonly PackageEntry[],
  problems: string[],
): void {
  const testSupportNames = registry.filter((p) => p.testSupport).map((p) => p.name);
  if (testSupportNames.length === 0) return;
  const forbiddenKinds = ["dependencies", "optionalDependencies", "peerDependencies"] as const;
  const manifests: readonly { label: string; path: string }[] = [
    { label: "根包（应用壳）", path: join(repoRoot, "package.json") },
    ...registry.map((p) => ({ label: p.name, path: join(repoRoot, p.dir, "package.json") })),
  ];
  for (const manifest of manifests) {
    const parsed = tryReadManifest(manifest.path);
    if (!parsed) continue;
    for (const kind of forbiddenKinds) {
      const deps = parsed[kind];
      if (deps === null || typeof deps !== "object") continue;
      for (const testSupport of testSupportNames) {
        if (!(testSupport in (deps as Record<string, unknown>))) continue;
        problems.push(
          `✗ 测试支持纯净性：${manifest.label} 的 ${kind} 出现 ${testSupport}\n` +
            `    测试支持只许经 devDependencies 消费（issue #1152 规则⑤）：生产依赖图零测试支持内容；` +
            `把该依赖移入 devDependencies（消费方为测试代码，不影响产物构建）`,
        );
      }
    }
  }
  for (const pkg of registry) {
    if (!pkg.testSupport) continue;
    const parsed = tryReadManifest(join(repoRoot, pkg.dir, "package.json"));
    if (!parsed) continue;
    const prodDeps = parsed.dependencies;
    if (prodDeps !== null && typeof prodDeps === "object" && Object.keys(prodDeps).length > 0) {
      problems.push(
        `✗ 测试支持纯净性：${pkg.name} 自身 dependencies 非空（${Object.keys(prodDeps as Record<string, unknown>).join(" ")}）\n` +
          `    测试支持包零生产依赖（issue #1152 规则⑤）：替身与接缝所需运行面全部走 devDependencies`,
      );
    }
  }
}

export interface UpwardImportRule {
  dir: string;
  forbidden: readonly string[];
  note: string;
}

export const FORBIDDEN_UPWARD_IMPORTS: readonly UpwardImportRule[] = [];

function hitsForbiddenSpecifier(specifier: string, forbidden: readonly string[]): string | null {
  for (const target of forbidden) {
    if (specifier === target || specifier.startsWith(`${target}/`)) return target;
  }
  return null;
}

function checkUpwardImports(repoRoot: string, problems: string[]): void {
  for (const rule of FORBIDDEN_UPWARD_IMPORTS) {
    const dir = join(repoRoot, rule.dir);
    if (!existsSync(dir)) {
      problems.push(
        `✗ 上行引用禁令：登记目录不存在：${rule.dir}（${rule.note}）\n` +
          `    目录改名/漂移后规则静默失效，须同步 FORBIDDEN_UPWARD_IMPORTS（issue #1156）`,
      );
      continue;
    }
    for (const f of collectSourceFiles(dir, rule.dir)) {
      const source = readFileSync(f.abs, "utf8");
      for (const hit of scanImportSpecifiers(source)) {
        const target = hitsForbiddenSpecifier(hit.specifier, rule.forbidden);
        if (!target) continue;
        problems.push(
          `✗ 上行引用禁令：${f.rel}:${hit.line} 引用 ${hit.specifier}\n` +
            `    ${hit.text}\n` +
            `    ${rule.dir} 为叶子层，不得引用 ${target}；把接缝迁到消费侧或改入参注入` +
            `（issue #1156 规则⑥）`,
        );
      }
    }
  }
}

export interface DeepModuleBoundary {
  module: string;
  allowedConsumers: readonly string[];
  note: string;
}

export const DEEP_MODULE_BOUNDARIES: readonly DeepModuleBoundary[] = [];

export const STORES_CLOSED_SET: readonly string[] = [];

function consumerAllowed(consumerRel: string, allowed: readonly string[]): boolean {
  return allowed.some((dir) => consumerRel === dir || consumerRel.startsWith(`${dir}/`));
}

function resolveShellSpecifier(repoRoot: string, consumerAbs: string, specifier: string): string {
  const abs = specifier.startsWith("@/")
    ? join(repoRoot, "src", specifier.slice(2))
    : resolve(dirname(consumerAbs), specifier);
  return relative(repoRoot, abs);
}

function hitsDeepModule(candRel: string, moduleRel: string): boolean {
  if (candRel === moduleRel) return true;
  const stem = moduleRel.replace(/\.ts$/, "");
  return candRel === stem || candRel === `${stem}.js`;
}

function isTestFile(rel: string): boolean {
  return rel.split("/").includes("__tests__") || /\.(test|spec)\.[tj]sx?$/.test(rel);
}

function checkDeepModuleBoundaries(repoRoot: string, problems: string[]): void {
  for (const entry of DEEP_MODULE_BOUNDARIES) {
    const moduleAbs = join(repoRoot, entry.module);
    if (!existsSync(moduleAbs)) {
      problems.push(
        `✗ 深模块边界：登记模块不存在：${entry.module}（${entry.note}）\n` +
          `    模块改名/删除后规则静默失效，须同步 DEEP_MODULE_BOUNDARIES（issue #1323 规则⑦）`,
      );
      continue;
    }
    for (const tree of ["src", "packages"]) {
      for (const f of collectSourceFiles(join(repoRoot, tree), tree)) {
        if (isTestFile(f.rel)) continue;
        const source = readFileSync(f.abs, "utf8");
        for (const hit of scanImportSpecifiers(source)) {
          if (!hit.specifier.startsWith("@/") && !hit.specifier.startsWith(".")) continue;
          const candRel = resolveShellSpecifier(repoRoot, f.abs, hit.specifier);
          if (!hitsDeepModule(candRel, entry.module)) continue;
          if (consumerAllowed(f.rel, entry.allowedConsumers)) continue;
          problems.push(
            `✗ 深模块边界：${f.rel}:${hit.line} 消费 ${entry.module}\n` +
              `    ${hit.text}\n` +
              `    ${entry.module} 为深模块，消费方限于白名单（${entry.allowedConsumers.join(" ")}）；` +
              `新消费方先评估扩白名单或改接缝（issue #1323 规则⑦ / ADR-0118 决策 7）`,
          );
        }
      }
    }
  }
}

function main(): void {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = process.argv[2] ?? join(scriptDir, "..");
  const fixtureManifestPath = process.argv[3];
  const registry: readonly PackageEntry[] = fixtureManifestPath
    ? loadFixtureManifest(fixtureManifestPath)
    : PACKAGES;

  const problems: string[] = [];

  const workspaceYamlPath = join(repoRoot, "pnpm-workspace.yaml");
  if (!existsSync(workspaceYamlPath)) {
    problems.push(`✗ workspace 骨架：pnpm-workspace.yaml 不存在（${repoRoot}）`);
  } else if (!workspaceDeclaresPackagesGlob(readFileSync(workspaceYamlPath, "utf8"))) {
    problems.push(
      `✗ workspace 骨架：pnpm-workspace.yaml 未以 glob 声明 ${MEMBER_DIR_GLOB}\n` +
        `    packages: 列表须含 - packages/*（成员可为空，新增子包自动入 workspace，issue #1149）`,
    );
  }

  checkMemberRegistration(repoRoot, registry, problems);
  checkNshUiSrcDirs(repoRoot, problems);
  checkDependencyDirection(repoRoot, registry, problems);
  checkDependencyConsumption(repoRoot, registry, problems);
  checkImportShapes(repoRoot, registry, problems);
  checkTestSupportPurity(repoRoot, registry, problems);
  checkUpwardImports(repoRoot, problems);
  checkDeepModuleBoundaries(repoRoot, problems);

  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    console.error(`❌ 前端结构守门失败：${problems.length} 处问题（issue #1149）`);
    process.exit(1);
  }
  console.log(
    `✓ 前端结构守门：pnpm-workspace.yaml 声明 ${MEMBER_DIR_GLOB}` +
      `· 成员登记 ${registry.length} 个（磁盘 ↔ PACKAGES 双向全等）` +
      `· 包依赖方向 ${registry.length} 包（方向表逐票补充 + 消费面声明边/反向全等核对）` +
      `· 跨包引用形态与深导入禁令扫描 ${collectSourceFiles(join(repoRoot, "packages"), "packages").length} 个文件` +
      `· 测试支持纯净性（${
        registry
          .filter((p) => p.testSupport)
          .map((p) => p.name)
          .join(" ") || "无"
      } 仅 devDependency 消费）` +
      `· 上行引用禁令 ${FORBIDDEN_UPWARD_IMPORTS.length} 条（${FORBIDDEN_UPWARD_IMPORTS.map((r) => r.dir).join(" ") || "无"}）` +
      `· 深模块边界 ${DEEP_MODULE_BOUNDARIES.length} 项（${DEEP_MODULE_BOUNDARIES.map((e) => e.module).join(" ") || "无"}）` +
      `· src/stores 闭集 ${STORES_CLOSED_SET.length} 项（${STORES_CLOSED_SET.join(" ")}）` +
      `· src 目录登记 ${NSH_UI_SRC_DIRS.length} 项（${NSH_UI_SRC_DIRS.join(" ")}）· src/ 与 src/views/ 目录名 kebab-case 核对`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
