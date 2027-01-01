#!/usr/bin/env bun

import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const DEFAULT_SOURCE = join(
  homedir(),
  "Library",
  "Application Support",
  "com.zhangheng.ledger",
  "ledger.db",
);
const LEGACY_BUNDLED = join(ROOT, "ext", "ledger-native", "assets", "demo_ledger.db.gz");
const SEED_DIR = join(ROOT, "ext", "ledger-native", "assets", "demo_seed");

export const EXCLUDED_TABLES = new Set([
  "account_balance_cache",
  "app_settings",
  "currencies",
  "exchange_rates",
  "fx_rate_history",
  "insurers",
  "sync_dirty",
  "sync_peer_positions",
  "sync_row_stamps",
  "sync_state",
]);

const REPLACE_TABLES = new Set(["categories"]);

const ONLINE_MARKET_SOURCES = ["sina", "tencent", "ecb", "eastmoney"];

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "NULL";
    return String(value);
  }
  if (typeof value === "bigint") return String(value);
  if (typeof value === "string") {
    return `'${value.replaceAll("'", "''")}'`;
  }
  if (value instanceof Uint8Array) {
    return `X'${Buffer.from(value).toString("hex")}'`;
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function tableColumns(db: Database, table: string): string[] {
  const rows = db.query(`PRAGMA table_info(${quoteIdent(table)})`).all() as { name: string }[];
  return rows.map((r) => r.name);
}

function dumpTableSql(db: Database, table: string, whereClause?: string): string {
  const cols = tableColumns(db, table);
  if (cols.length === 0) return "";
  const verb = REPLACE_TABLES.has(table) ? "INSERT OR REPLACE" : "INSERT";
  const colList = cols.map(quoteIdent).join(",");
  const where = whereClause ? ` WHERE ${whereClause}` : "";
  const orderBy = cols.includes("id")
    ? " ORDER BY id"
    : ` ORDER BY ${cols.map(quoteIdent).join(",")}`;
  const rows = db
    .query(`SELECT ${colList} FROM ${quoteIdent(table)}${where}${orderBy}`)
    .values() as unknown[][];
  if (rows.length === 0) return "";
  const plainCols = cols.join(",");
  const tuples = rows.map((row) => `(${row.map(sqlLiteral).join(",")})`);
  return `${verb} INTO ${table} (${plainCols}) VALUES\n${tuples.join(",\n")};\n`;
}

function buildManualMarketPricesSql(db: Database): string {
  const rows = db
    .query(
      `SELECT p.id, p.instrument_id, p.trade_date, p.price_cents, p.currency_code,
              p.created_at, p.updated_at, p.device_id
       FROM price_history p
       JOIN (
         SELECT instrument_id, MAX(trade_date) AS max_date
         FROM price_history
         WHERE source = 'manual'
         GROUP BY instrument_id
       ) latest
         ON latest.instrument_id = p.instrument_id
        AND latest.max_date = p.trade_date
       WHERE p.source = 'manual'
       ORDER BY p.instrument_id;`,
    )
    .all() as {
    id: string;
    instrument_id: string;
    trade_date: string;
    price_cents: number;
    currency_code: string;
    created_at: string;
    updated_at: string;
    device_id: string;
  }[];
  if (rows.length === 0) return "";
  const tuples = rows.map(
    (r) =>
      `(${sqlLiteral(r.id)},${sqlLiteral(r.instrument_id)},${sqlLiteral(r.price_cents)},${sqlLiteral(r.currency_code)},${sqlLiteral(r.trade_date)},${sqlLiteral(r.trade_date)},'manual',${sqlLiteral(r.created_at)},${sqlLiteral(r.updated_at)},1,${sqlLiteral(r.device_id)})`,
  );
  return `INSERT INTO market_prices (id,instrument_id,price_cents,currency_code,priced_at,nav_date,source,created_at,updated_at,version,device_id) VALUES\n${tuples.join(",\n")};\n`;
}

function main(): void {
  const sourceIndex = process.argv.indexOf("--source");
  const fromLegacyBundled = process.argv.includes("--from-legacy-bundled");
  if (fromLegacyBundled && sourceIndex >= 0) {
    throw new Error("--from-legacy-bundled 与 --source 不能同时使用");
  }
  let source =
    sourceIndex >= 0 && process.argv[sourceIndex + 1]
      ? resolve(process.argv[sourceIndex + 1])
      : DEFAULT_SOURCE;

  const workDir = mkdtempSync(join(tmpdir(), "ledger-demo-seed-"));
  try {
    if (fromLegacyBundled) {
      if (!existsSync(LEGACY_BUNDLED)) {
        throw new Error(`旧随包快照不存在：${LEGACY_BUNDLED}`);
      }
      source = join(workDir, "legacy.db");
      writeFileSync(source, gunzipSync(readFileSync(LEGACY_BUNDLED)));
    }
    if (!existsSync(source)) {
      throw new Error(`演示数据源库不存在：${source}`);
    }

    const db = new Database(source, { readonly: true });
    try {
      const integrity = (
        db.query("PRAGMA integrity_check").get() as { integrity_check: string } | null
      )?.integrity_check;
      if (integrity !== "ok") {
        throw new Error(`演示数据源库完整性检查失败：${String(integrity)}`);
      }

      const tables = (
        db
          .query(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
          )
          .all() as { name: string }[]
      ).map((r) => r.name);

      const stagedDir = join(workDir, "demo_seed");
      mkdirSync(stagedDir, { recursive: true });
      let totalBytes = 0;
      let fileCount = 0;
      const onlineWhere = `source NOT IN (${ONLINE_MARKET_SOURCES.map(sqlLiteral).join(",")})`;

      for (const table of tables) {
        if (EXCLUDED_TABLES.has(table)) continue;
        let sql = "";
        if (table === "price_history") {
          sql = dumpTableSql(db, table, onlineWhere);
        } else if (table === "market_prices") {
          sql = buildManualMarketPricesSql(db);
        } else {
          sql = dumpTableSql(db, table);
        }
        if (!sql.trim()) continue;
        writeFileSync(join(stagedDir, `${table}.sql`), sql);
        totalBytes += Buffer.byteLength(sql, "utf8");
        fileCount += 1;
      }

      rmSync(SEED_DIR, { recursive: true, force: true });
      mkdirSync(SEED_DIR, { recursive: true });
      for (const name of readdirSync(stagedDir).sort()) {
        writeFileSync(join(SEED_DIR, name), readFileSync(join(stagedDir, name)));
      }
      console.log(`演示账本 SQL 种子已生成：${SEED_DIR}\ntables=${fileCount} bytes=${totalBytes}`);
    } finally {
      db.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  main();
}
