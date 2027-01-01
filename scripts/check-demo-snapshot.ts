#!/usr/bin/env bun

import { Database } from "bun:sqlite";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ROOT = join(fileURLToPath(import.meta.url), "..", "..");

export const SEED_DIR_REL = "ext/ledger-native/assets/demo_seed";
export const MIGRATIONS_REL = "backend/migrations";
export const REGENERATE_COMMAND = "bun scripts/generate-demo-book.ts --source <ledger.db>";

const MIGRATION_FILE_RE = /^V(\d+)__.+\.sql$/;

export const FORBIDDEN_SEED_FILES = new Set([
  "account_balance_cache.sql",
  "app_settings.sql",
  "currencies.sql",
  "exchange_rates.sql",
  "fx_rate_history.sql",
  "insurers.sql",
  "sync_dirty.sql",
  "sync_peer_positions.sql",
  "sync_row_stamps.sql",
  "sync_state.sql",
]);

export function countMigrations(names: readonly string[]): number {
  return names.filter((name) => MIGRATION_FILE_RE.test(name)).length;
}

export function migrationNameProblem(names: readonly string[]): string | null {
  const seen = new Set<number>();
  for (const name of names) {
    if (!name.endsWith(".sql")) continue;
    const match = MIGRATION_FILE_RE.exec(name);
    if (match === null) {
      return `迁移文件名不匹配 V<数字>__<名称>.sql：${name}`;
    }
    const version = Number(match[1]);
    if (seen.has(version)) {
      return `迁移版本号重复 V${version}：${name}`;
    }
    seen.add(version);
  }
  return null;
}

export function verifyDemoSeeds(root: string): { tableCount: number; migrationCount: number } {
  const seedDir = join(root, SEED_DIR_REL);
  if (!existsSync(seedDir)) {
    throw new Error(`演示账本 SQL 种子目录不存在：${SEED_DIR_REL}`);
  }
  const migrationsDir = join(root, MIGRATIONS_REL);
  if (!existsSync(migrationsDir)) {
    throw new Error(`迁移目录不存在：${MIGRATIONS_REL}`);
  }
  const migrationNames = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => name.endsWith(".sql"));
  const nameProblem = migrationNameProblem(migrationNames);
  if (nameProblem !== null) {
    throw new Error(nameProblem);
  }
  const sortedMigrations = [...migrationNames].sort((a, b) => {
    const na = Number(MIGRATION_FILE_RE.exec(a)?.[1] ?? 0);
    const nb = Number(MIGRATION_FILE_RE.exec(b)?.[1] ?? 0);
    return na - nb;
  });

  const seedEntries = readdirSync(seedDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  if (seedEntries.length === 0) {
    throw new Error(`演示账本 SQL 种子目录为空：${SEED_DIR_REL}`);
  }
  for (const name of seedEntries) {
    if (!name.endsWith(".sql")) {
      throw new Error(`演示账本 SQL 种子目录含非 .sql 文件：${name}`);
    }
    if (FORBIDDEN_SEED_FILES.has(name)) {
      throw new Error(`演示账本 SQL 种子包含应剔除的同步/缓存/默认表文件：${name}`);
    }
  }

  const db = new Database(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = OFF;");
    db.exec("ATTACH DATABASE ':memory:' AS sync;");
    for (const mig of sortedMigrations) {
      db.exec(readFileSync(join(migrationsDir, mig), "utf8"));
    }
    db.exec("DETACH DATABASE sync;");
    db.exec("BEGIN;");
    for (const seed of seedEntries) {
      try {
        db.exec(readFileSync(join(seedDir, seed), "utf8"));
      } catch (error) {
        throw new Error(
          `种子文件 ${seed} 在当前迁移链上导入失败：${error instanceof Error ? error.message : String(error)}——请检查列定义或运行：${REGENERATE_COMMAND}`,
        );
      }
    }
    db.exec("COMMIT;");
    db.exec("PRAGMA foreign_keys = ON;");
    const fkRows = db.query("PRAGMA foreign_key_check;").all();
    if (fkRows.length > 0) {
      throw new Error(`演示账本 SQL 种子存在 ${fkRows.length} 处外键约束冲突`);
    }
    const integrity = (
      db.query("PRAGMA integrity_check;").get() as { integrity_check: string } | null
    )?.integrity_check;
    if (integrity !== "ok") {
      throw new Error(`演示账本 SQL 种子完整性检查失败：${String(integrity)}`);
    }
    for (const table of ["price_history", "market_prices"]) {
      const hasTable = db
        .query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
        .get(table);
      if (!hasTable) continue;
      const online = (
        db
          .query(
            `SELECT COUNT(*) AS cnt FROM "${table}" WHERE source IN ('sina','tencent','ecb','eastmoney')`,
          )
          .get() as { cnt: number }
      ).cnt;
      if (online > 0) {
        throw new Error(`演示账本 ${table} 含 ${online} 条网上同步行情行，应予以剔除`);
      }
    }
    return { tableCount: seedEntries.length, migrationCount: sortedMigrations.length };
  } finally {
    db.close();
  }
}

function fail(message: string): never {
  console.error(`✗ 演示账本种子守门：${message}`);
  process.exit(1);
}

function main(): void {
  const root = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_ROOT;
  try {
    const { tableCount, migrationCount } = verifyDemoSeeds(root);
    console.log(
      `✓ 演示账本种子守门通过：${tableCount} 个 SQL 种子表在 ${migrationCount} 个迁移上导入成功且通过外键与完整性校验`,
    );
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
