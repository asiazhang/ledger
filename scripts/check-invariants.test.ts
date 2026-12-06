import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-invariants.ts");
const run = (args: string[] = []) => runGateScript(script, args);

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const DEFAULT_FILES: Record<string, string> = {
  "crates/accounts/src/balance.rs":
    'pub fn refresh() { let _ = "INSERT INTO account_balance_cache (account_id, balance_cents, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(account_id) DO UPDATE SET balance_cents = excluded.balance_cents"; }',
};

function makeFixture(files: Record<string, string | null>): string {
  const dir = mkdtempSync(join(tmpdir(), "check-invariants-"));
  tempDirs.push(dir);
  const all: Record<string, string | null> = { ...DEFAULT_FILES, ...files };
  for (const [name, content] of Object.entries(all)) {
    if (content === null) continue;
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

describe("check-invariants（account_balance_cache 单写入口与禁增量更新守门，issue #2233）", () => {
  it("默认扫描本仓：零违规通过并明示唯一写入口", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.output).toContain("account_balance_cache");
    expect(r.output).toContain("crates/accounts/src/balance.rs");
  });

  it("负向判据：唯一写入口之外的生产代码 DML（INSERT/UPDATE/DELETE/REPLACE 及库名限定）即红并定位到 文件:行", () => {
    const dir = makeFixture({
      "crates/transaction/src/write/rogue.rs": [
        "pub fn rogue(conn: &rusqlite::Connection) {",
        '  let _ = conn.execute("INSERT INTO account_balance_cache (account_id, balance_cents, updated_at) VALUES (?1, ?2, ?3)", []);',
        '  let _ = conn.execute("INSERT OR REPLACE INTO main.account_balance_cache VALUES (?1, ?2, ?3)", []);',
        '  let _ = conn.execute("UPDATE account_balance_cache SET balance_cents = 0 WHERE account_id = ?1", []);',
        '  let _ = conn.execute("DELETE FROM account_balance_cache WHERE account_id = ?1", []);',
        '  let _ = conn.execute("REPLACE INTO account_balance_cache VALUES (?1, ?2, ?3)", []);',
        "}",
      ].join("\n"),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crates/transaction/src/write/rogue.rs:2");
    expect(r.output).toContain("crates/transaction/src/write/rogue.rs:3");
    expect(r.output).toContain("crates/transaction/src/write/rogue.rs:4");
    expect(r.output).toContain("crates/transaction/src/write/rogue.rs:5");
    expect(r.output).toContain("crates/transaction/src/write/rogue.rs:6");
  });

  it("唯一写入口（crates/accounts/src/balance.rs）内全量重算 DML 放行；入口文件缺失即红", () => {
    const ok = run([makeFixture({})]);
    expect(ok.status).toBe(0);

    const missing = run([makeFixture({ "crates/accounts/src/balance.rs": null })]);
    expect(missing.status).toBe(1);
    expect(missing.output).toContain("crates/accounts/src/balance.rs");
  });

  it("SELECT 查询、Rust 注释与非 SQL 中文提示串不误报", () => {
    const dir = makeFixture({
      "crates/dashboard/src/read.rs": [
        "// UPDATE account_balance_cache SET balance_cents = balance_cents + 1",
        "/* DELETE FROM account_balance_cache */",
        "pub fn read(conn: &rusqlite::Connection) {",
        '  let _ = conn.prepare("SELECT balance_cents FROM account_balance_cache WHERE account_id = ?1");',
        '  println!("该段耗时经既有耗时日志按语句归因：RUST_LOG=debug 重跑后按「INSERT INTO account_balance_cache」检索全量明细（DEBUG 级）");',
        '  println!("debug: skip UPDATE account_balance_cache in dry-run");',
        "}",
      ].join("\n"),
    });
    const r = run([dir]);
    expect(r.status).toBe(0);
  });

  it("测试路径（tests.rs / tests/ / test_support/ / src-tauri/tests/）与 migrations/ 豁免", () => {
    const dir = makeFixture({
      "crates/dashboard/src/tests.rs":
        'fn t() { let _ = "UPDATE account_balance_cache SET balance_cents = balance_cents + 1"; }',
      "crates/transaction/src/write/tests/balance_cache.rs":
        "fn t() { let _ = \"DELETE FROM account_balance_cache WHERE account_id = 'a'\"; }",
      "src/test_support/seed.rs":
        "pub fn s() { let _ = \"INSERT INTO account_balance_cache (account_id, balance_cents, updated_at) VALUES ('a', 0, 't')\"; }",
      "tests/e2e/balance_steps.rs":
        'fn step() { let _ = "UPDATE account_balance_cache SET balance_cents = balance_cents - 100"; }',
      "migrations/V017__balance_net_worth_cache.sql":
        "INSERT INTO account_balance_cache (account_id, balance_cents, updated_at) VALUES ('a', 0, 't');",
    });
    const r = run([dir]);
    expect(r.status).toBe(0);
  });

  it("内联 #[cfg(test)] 块豁免，且 #[cfg(test)] mod tests; 外挂声明不屏蔽后续生产代码", () => {
    const okDir = makeFixture({
      "src/cross_book_summary.rs": [
        "pub fn read() {}",
        "",
        "#[cfg(test)]",
        "mod tests {",
        "  const S: &str = \"UPDATE account_balance_cache SET balance_cents = balance_cents + 5555 WHERE account_id = 'acc-inv'\";",
        '  const BRACE: &str = "{ unmatched brace inside test string";',
        "}",
      ].join("\n"),
    });
    expect(run([okDir]).status).toBe(0);

    const leakedDir = makeFixture({
      "src/leaked.rs": [
        "#[cfg(test)]",
        "mod tests;",
        "",
        "pub fn rogue() {",
        '  let _ = "DELETE FROM account_balance_cache";',
        "}",
      ].join("\n"),
    });
    const leaked = run([leakedDir]);
    expect(leaked.status).toBe(1);
    expect(leaked.output).toContain("src/leaked.rs:5");
  });

  it("负向判据：禁止对 account_balance_cache 做 balance_cents = balance_cents +/- 增量更新（即使在唯一写入口内）", () => {
    const plusInAllowed = makeFixture({
      "crates/accounts/src/balance.rs": [
        "pub fn add(conn: &rusqlite::Connection) {",
        '  let _ = conn.execute("UPDATE account_balance_cache SET balance_cents = balance_cents + 100 WHERE account_id = ?1", []);',
        "}",
      ].join("\n"),
    });
    const rPlus = run([plusInAllowed]);
    expect(rPlus.status).toBe(1);
    expect(rPlus.output).toContain("crates/accounts/src/balance.rs:2");

    const minusInAllowed = makeFixture({
      "crates/accounts/src/balance.rs": [
        "pub fn sub(conn: &rusqlite::Connection) {",
        '  let _ = conn.execute("UPDATE account_balance_cache SET updated_at = ?1, balance_cents = balance_cents - ?2 WHERE account_id = ?3", []);',
        "}",
      ].join("\n"),
    });
    const rMinus = run([minusInAllowed]);
    expect(rMinus.status).toBe(1);
    expect(rMinus.output).toContain("crates/accounts/src/balance.rs:2");

    const upsertInAllowed = makeFixture({
      "crates/accounts/src/balance.rs": [
        "pub fn upsert(conn: &rusqlite::Connection) {",
        '  let _ = conn.execute("INSERT INTO account_balance_cache (account_id, balance_cents, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(account_id) DO UPDATE SET balance_cents = balance_cents + excluded.balance_cents", []);',
        "}",
      ].join("\n"),
    });
    const rUpsert = run([upsertInAllowed]);
    expect(rUpsert.status).toBe(1);
    expect(rUpsert.output).toContain("crates/accounts/src/balance.rs:2");

    const acrossStmt = makeFixture({
      "crates/accounts/src/balance.rs": [
        "pub fn ok(conn: &rusqlite::Connection) {",
        '  let _ = conn.execute("INSERT INTO account_balance_cache (account_id, balance_cents, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(account_id) DO UPDATE SET balance_cents = excluded.balance_cents", []);',
        '  let _ = conn.execute("UPDATE other_cache SET balance_cents = balance_cents + 1", []);',
        "}",
      ].join("\n"),
    });
    expect(run([acrossStmt]).status).toBe(0);

    const multilineIncremental = makeFixture({
      "crates/accounts/src/balance.rs": [
        "pub fn multiline(conn: &rusqlite::Connection) {",
        '  let _ = conn.execute(r#"',
        "    UPDATE account_balance_cache",
        "    SET balance_cents = balance_cents + 50",
        '    WHERE account_id = ?1"#, []);',
        "}",
      ].join("\n"),
    });
    const rMulti = run([multilineIncremental]);
    expect(rMulti.status).toBe(1);
    expect(rMulti.output).toContain("crates/accounts/src/balance.rs:4");
  });
});
