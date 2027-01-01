#!/usr/bin/env bun

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const DEFAULT_SOURCE = join(
  homedir(),
  "Library",
  "Application Support",
  "com.zhangheng.ledger",
  "ledger.db",
);
const OUTPUT = join(ROOT, "ext", "ledger-native", "assets", "demo_ledger.db.gz");

const sourceIndex = process.argv.indexOf("--source");
const fromBundled = process.argv.includes("--from-bundled");
if (fromBundled && sourceIndex >= 0) {
  throw new Error("--from-bundled 与 --source 不能同时使用");
}
let source =
  sourceIndex >= 0 && process.argv[sourceIndex + 1]
    ? resolve(process.argv[sourceIndex + 1])
    : DEFAULT_SOURCE;

if (!fromBundled && !existsSync(source)) {
  throw new Error(`演示数据源库不存在：${source}`);
}

const workDir = mkdtempSync(join(tmpdir(), "ledger-demo-book-"));
const tmpDb = join(workDir, "ledger.db");

try {
  if (fromBundled) {
    if (!existsSync(OUTPUT)) {
      throw new Error(`仓内演示快照不存在：${OUTPUT}`);
    }
    source = join(workDir, "bundled-source.db");
    writeFileSync(source, gunzipSync(readFileSync(OUTPUT)));
  }
  execFileSync("sqlite3", ["-readonly", source, `.backup '${tmpDb}'`], { stdio: "pipe" });
  const integrity = execFileSync("sqlite3", ["-readonly", tmpDb, "PRAGMA integrity_check"], {
    encoding: "utf8",
  }).trim();
  if (integrity !== "ok") {
    throw new Error(`演示数据源库完整性检查失败：${integrity}`);
  }
  const version = Number(
    execFileSync("sqlite3", ["-readonly", tmpDb, "PRAGMA user_version"], {
      encoding: "utf8",
    }).trim(),
  );
  const migrationsDir = join(ROOT, "backend", "migrations");
  const migrations = readdirSync(migrationsDir)
    .filter((name) => /^V\d{3}__.+\.sql$/.test(name))
    .sort();
  if (version > migrations.length) {
    throw new Error(`源库 schema 版本 ${version} 超前于迁移链 ${migrations.length}`);
  }
  let currentVersion = version;
  for (const name of migrations) {
    const num = Number(name.slice(1, 4));
    if (num <= currentVersion) continue;
    try {
      execFileSync("sqlite3", [tmpDb], {
        input: readFileSync(join(migrationsDir, name)),
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      const message = String(error);
      if (!message.includes("duplicate column name")) throw error;
    }
    currentVersion = num;
  }
  if (currentVersion !== migrations.length) {
    execFileSync("sqlite3", [tmpDb, `PRAGMA user_version = ${migrations.length}`], {
      stdio: "pipe",
    });
  }
  const raw = readFileSync(tmpDb);
  if (raw.subarray(0, 16).toString("utf8") !== "SQLite format 3\0") {
    throw new Error("演示数据源库不是明文 SQLite 文件");
  }
  const compressed = gzipSync(raw, { level: 9 });
  mkdirSync(dirname(OUTPUT), { recursive: true });
  const tmpOut = `${OUTPUT}.tmp`;
  writeFileSync(tmpOut, compressed);
  renameSync(tmpOut, OUTPUT);
  console.log(
    `演示账本快照已生成：${OUTPUT}\nschema=${migrations.length} raw=${raw.length} gzip=${compressed.length}`,
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
