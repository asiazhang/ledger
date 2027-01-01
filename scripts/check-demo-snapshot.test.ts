import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  countMigrations,
  migrationNameProblem,
  readSnapshotUserVersion,
  readSqliteUserVersion,
} from "./check-demo-snapshot.ts";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-demo-snapshot.ts");
const run = (args: string[] = []) => runGateScript(script, args);

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function sqliteHeader(userVersion: number): Buffer {
  const raw = Buffer.alloc(100);
  Buffer.from("SQLite format 3\0", "utf8").copy(raw, 0);
  raw.writeUInt32BE(userVersion, 60);
  return raw;
}

function makeFixture(snapshotGz: Buffer, migrationCount: number): string {
  const dir = mkdtempSync(join(tmpdir(), "check-demo-snapshot-"));
  tempDirs.push(dir);
  const snapshotPath = join(dir, "ext/ledger-native/assets/demo_ledger.db.gz");
  mkdirSync(dirname(snapshotPath), { recursive: true });
  writeFileSync(snapshotPath, snapshotGz);
  const migrationsDir = join(dir, "backend/migrations");
  mkdirSync(migrationsDir, { recursive: true });
  for (let i = 1; i <= migrationCount; i += 1) {
    writeFileSync(
      join(migrationsDir, `V${String(i).padStart(3, "0")}__fixture_${i}.sql`),
      "-- fixture\n",
    );
  }
  return dir;
}

describe("check-demo-snapshot（演示账本快照 schema 版本守门，ADR-0162）", () => {
  it("纯函数：从 SQLite 文件头读 user_version 并计数迁移文件", () => {
    expect(readSqliteUserVersion(sqliteHeader(49))).toBe(49);
    expect(readSnapshotUserVersion(gzipSync(sqliteHeader(50)))).toBe(50);
    expect(() => readSqliteUserVersion(Buffer.from("not-a-sqlite-db"))).toThrow();
    expect(() => readSqliteUserVersion(Buffer.alloc(100, 0x78))).toThrow("魔数");
    expect(countMigrations(["V001__a.sql", "V050__b.sql", "README.md", "V3__c.sql"])).toBe(3);
    expect(migrationNameProblem(["V001__a.sql", "README.md"])).toBeNull();
    expect(migrationNameProblem(["V1__a.sql"])).toBeNull();
    expect(migrationNameProblem(["v001__a.sql"])).toContain("不匹配");
    expect(migrationNameProblem(["V001__a.sql", "V1__b.sql"])).toContain("重复");
  });

  it("默认扫描本仓：随包快照 schema 与迁移链计数一致（门槛路径全绿）", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.output).toContain("演示账本快照版本守门通过");
  });

  it("负向判据：快照版本落后于迁移链即红，并给出再生命令", () => {
    const dir = makeFixture(gzipSync(sqliteHeader(1)), 2);
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("快照 schema 版本 1 与当前迁移链计数 2 不一致");
    expect(r.output).toContain("bun scripts/generate-demo-book.ts --from-bundled");
  });

  it("快照版本与迁移链计数一致即绿", () => {
    const dir = makeFixture(gzipSync(sqliteHeader(2)), 2);
    const r = run([dir]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("快照 schema 2 与迁移链计数 2 一致");
  });

  it("迁移目录含拼错命名的 .sql 时红（与 build.rs 失败语义对齐）", () => {
    const dir = makeFixture(gzipSync(sqliteHeader(2)), 2);
    writeFileSync(join(dir, "backend/migrations/V003_bad.sql"), "-- fixture\n");
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("迁移文件名不匹配");
  });

  it("快照不是有效 gzip 时红并报告解压失败", () => {
    const dir = makeFixture(Buffer.from("not a gzip stream"), 2);
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("演示账本快照解压失败");
  });
});
