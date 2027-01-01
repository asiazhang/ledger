#!/usr/bin/env bun

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const DEFAULT_ROOT = join(fileURLToPath(import.meta.url), "..", "..");

export const SNAPSHOT_REL = "ext/ledger-native/assets/demo_ledger.db.gz";
export const MIGRATIONS_REL = "backend/migrations";
export const REGENERATE_COMMAND = "bun scripts/generate-demo-book.ts --from-bundled";

const SQLITE_MAGIC = "SQLite format 3\0";
const SQLITE_HEADER_BYTES = 100;
const USER_VERSION_OFFSET = 60;
const MIGRATION_FILE_RE = /^V(\d+)__.+\.sql$/;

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

export function readSqliteUserVersion(raw: Buffer): number {
  if (raw.length < SQLITE_HEADER_BYTES) {
    throw new Error("演示账本快照过短，不是有效的 SQLite 数据库");
  }
  if (raw.subarray(0, 16).toString("utf8") !== SQLITE_MAGIC) {
    throw new Error("演示账本快照不是有效的 SQLite 数据库（文件头魔数不符）");
  }
  return raw.readUInt32BE(USER_VERSION_OFFSET);
}

export function readSnapshotUserVersion(gz: Buffer): number {
  let raw: Buffer;
  try {
    raw = gunzipSync(gz);
  } catch (error) {
    throw new Error(
      `演示账本快照解压失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return readSqliteUserVersion(raw);
}

function fail(message: string): never {
  console.error(`✗ 演示账本快照版本守门：${message}`);
  process.exit(1);
}

function main(): void {
  const root = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_ROOT;
  const snapshotPath = join(root, SNAPSHOT_REL);
  if (!existsSync(snapshotPath)) {
    fail(`随包演示快照不存在：${SNAPSHOT_REL}`);
  }
  const migrationsDir = join(root, MIGRATIONS_REL);
  if (!existsSync(migrationsDir)) {
    fail(`迁移目录不存在：${MIGRATIONS_REL}`);
  }
  const migrationNames = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const nameProblem = migrationNameProblem(migrationNames);
  if (nameProblem !== null) {
    fail(nameProblem);
  }
  const expected = countMigrations(migrationNames);
  let actual: number;
  try {
    actual = readSnapshotUserVersion(readFileSync(snapshotPath));
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  if (actual !== expected) {
    fail(
      `演示账本快照 schema 版本 ${actual} 与当前迁移链计数 ${expected} 不一致` +
        `——新增迁移后须同步快照，先运行：${REGENERATE_COMMAND}`,
    );
  }
  console.log(`✓ 演示账本快照版本守门通过：快照 schema ${actual} 与迁移链计数 ${expected} 一致`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
