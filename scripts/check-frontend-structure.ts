#!/usr/bin/env bun

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readDirEntries } from "./gate-primitives.ts";

export const NSH_UI_SRC_DIRS: readonly string[] = [
  "app/views/accounts",
  "app/views/ai",
  "app/views/budget",
  "app/views/categories",
  "app/views/cross-book",
  "app/views/dashboard",
  "app/views/investment",
  "app/views/item",
  "app/views/loan",
  "app/views/merchants",
  "app/views/pension",
  "app/views/physical-asset",
  "app/views/policy",
  "app/views/reports",
  "app/views/savings-goal",
  "app/views/scheduled",
  "app/views/search",
  "app/views/settings",
  "app/views/transaction",
];

const NSH_UI_SRC_KEBAB_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function checkNshUiSrcDirs(repoRoot: string, problems: string[]): void {
  for (const dir of NSH_UI_SRC_DIRS) {
    if (!existsSync(join(repoRoot, dir))) {
      problems.push(
        `✗ src 目录登记：登记目录不存在：${dir}（目录改名/漂移后规则静默失效，须同步 NSH_UI_SRC_DIRS，issue #2733）`,
      );
    }
  }
  for (const parent of ["app", "app/views"]) {
    const parentAbs = join(repoRoot, parent);
    if (!existsSync(parentAbs)) continue;
    for (const entry of readDirEntries(parentAbs)) {
      if (!entry.isDirectory) continue;
      if (entry.name === ".nsh") continue;
      if (NSH_UI_SRC_KEBAB_PATTERN.test(entry.name)) continue;
      problems.push(
        `✗ src 目录命名：${parent}/${entry.name} 非 kebab-case（目录名须为小写字母数字连字符段，issue #2733）`,
      );
    }
  }
}

function main(): void {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = process.argv[2] ?? join(scriptDir, "..");
  const problems: string[] = [];

  checkNshUiSrcDirs(repoRoot, problems);

  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    console.error(`❌ 前端结构守门失败：${problems.length} 处问题（issue #2762）`);
    process.exit(1);
  }
  console.log(
    `✓ 前端结构守门：src 目录登记 ${NSH_UI_SRC_DIRS.length} 项（${NSH_UI_SRC_DIRS.join(" ")}）· app/ 与 app/views/ 目录名 kebab-case 核对`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
