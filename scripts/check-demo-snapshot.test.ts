import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";
import { countMigrations, migrationNameProblem, verifyDemoSeeds } from "./check-demo-snapshot.ts";

const script = gateScript("check-demo-snapshot.ts");
const runGate = (target: string, args: string[] = []) => runGateScript(target, args);
const tempDirs: string[] = [];

function makeFixture(options: {
  migrations?: Record<string, string>;
  seeds?: Record<string, string>;
}): string {
  const dir = mkdtempSync(join(tmpdir(), "check-demo-seed-"));
  tempDirs.push(dir);
  const migrationsDir = join(dir, "backend/migrations");
  mkdirSync(migrationsDir, { recursive: true });
  const migrations = options.migrations ?? {
    "V001__init.sql": "CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL);",
    "V002__market.sql": "CREATE TABLE price_history (id TEXT PRIMARY KEY, source TEXT NOT NULL);",
  };
  for (const [name, content] of Object.entries(migrations)) {
    writeFileSync(join(migrationsDir, name), content);
  }
  if (options.seeds) {
    const seedDir = join(dir, "ext/ledger-native/assets/demo_seed");
    mkdirSync(seedDir, { recursive: true });
    for (const [name, content] of Object.entries(options.seeds)) {
      writeFileSync(join(seedDir, name), content);
    }
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("check-demo-snapshot（演示账本 SQL 种子守门，ADR-0162）", () => {
  test("passes when seeds import cleanly against current migrations", () => {
    const root = makeFixture({
      seeds: {
        "items.sql": "INSERT INTO items (id,name) VALUES ('i1','台灯');\n",
      },
    });
    const r = runGate(script, [root]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("通过");
  });

  test("fails when seed directory is missing or empty", () => {
    const missing = makeFixture({});
    const r1 = runGate(script, [missing]);
    expect(r1.status).toBe(1);
    expect(r1.output).toContain("不存在");

    const empty = makeFixture({ seeds: {} });
    const r2 = runGate(script, [empty]);
    expect(r2.status).toBe(1);
    expect(r2.output).toContain("为空");
  });

  test("fails when forbidden sync or cache seed file is present", () => {
    const root = makeFixture({
      seeds: {
        "items.sql": "INSERT INTO items (id,name) VALUES ('i1','台灯');\n",
        "fx_rate_history.sql": "",
      },
    });
    const r = runGate(script, [root]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("fx_rate_history.sql");
  });

  test("fails when online market price rows sneak into seed", () => {
    const root = makeFixture({
      seeds: {
        "price_history.sql": "INSERT INTO price_history (id,source) VALUES ('p1','sina');\n",
      },
    });
    const r = runGate(script, [root]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("网上同步行情");
  });

  test("fails when migration adds a NOT NULL column without default breaking seed import", () => {
    const root = makeFixture({
      migrations: {
        "V001__init.sql":
          "CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL);",
      },
      seeds: {
        "items.sql": "INSERT INTO items (id,name) VALUES ('i1','台灯');\n",
      },
    });
    const r = runGate(script, [root]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("items.sql");
    expect(r.output).toContain("bun scripts/generate-demo-book.ts --source <ledger.db>");
  });

  test("explicit column inserts remain compatible with added nullable/default columns", () => {
    const root = makeFixture({
      migrations: {
        "V001__init.sql":
          "CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT, flag INTEGER NOT NULL DEFAULT 0);",
      },
      seeds: {
        "items.sql": "INSERT INTO items (id,name) VALUES ('i1','台灯');\n",
      },
    });
    expect(verifyDemoSeeds(root)).toEqual({ tableCount: 1, migrationCount: 1 });
  });

  test("flags duplicate or malformed migration filenames", () => {
    expect(countMigrations(["V001__init.sql", "README.md", "V002__next.sql"])).toBe(2);
    expect(migrationNameProblem(["V001__a.sql", "V1__b.sql"])).toContain("重复");
    expect(migrationNameProblem(["bad.sql"])).toContain("不匹配");
    expect(migrationNameProblem(["V001__a.sql", "V002__b.sql"])).toBeNull();
  });
});
