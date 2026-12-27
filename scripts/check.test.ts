import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  affectedTestFiles,
  partitionLanes,
  resolveScopedBunTest,
  type ScriptFileInput,
} from "./check.ts";
import { GATE_MOUNTS } from "./gate-mounts.ts";

const repoRoot = process.cwd();
const runner = join(repoRoot, "scripts", "check.ts");

function runRunner(args: string[]) {
  return spawnSync("bun", [runner, ...args], { cwd: repoRoot, encoding: "utf8" });
}

describe("并行编排器接线（删除即变红，issue #2441）", () => {
  it("--list --full 枚举登记表全部门且每行含登记命令（删编排接线即红）", () => {
    const result = runRunner(["--list", "--full"]);
    expect(result.status, `编排器 --list 退出码异常：${result.stderr ?? ""}`).toBe(0);
    const rows = (result.stdout ?? "")
      .split("\n")
      .map((line) => line.split("\t"))
      .filter((parts) => parts.length >= 3);
    expect(
      rows.map((parts) => parts[0]),
      "--list 门 id 集/顺序与登记表不一致（删编排派发或登记即红）",
    ).toEqual(GATE_MOUNTS.map((entry) => entry.id));
    for (const entry of GATE_MOUNTS) {
      const row = rows.find((parts) => parts[0] === entry.id);
      expect(row?.[2] ?? "", `门 ${entry.id} 的 --list 行缺登记命令`).toContain(
        entry.command.join(" "),
      );
    }
    for (const row of rows) {
      const entry = GATE_MOUNTS.find((candidate) => candidate.id === row[0]);
      const marked = (row[2] ?? "").includes("[cargo-serial]");
      expect(marked, `cargo 车道标记与登记 lane 不一致：${row[0]}`).toBe(entry?.lane === "cargo");
    }
  });

  it("--only 真实执行单门（登记命令被真正派发执行的观察面）", () => {
    const result = runRunner(["--only", "oxlint"]);
    expect(result.status, `--only oxlint 应通过：${result.stdout ?? ""}`).toBe(0);
    expect(result.stdout ?? "").toContain("oxlint");
    expect(result.stdout ?? "").toContain("所有检查通过");
  });

  it("--only 未知门 id 退出码 2", () => {
    const result = runRunner(["--only", "no-such-gate-9898"]);
    expect(result.status).toBe(2);
  });

  it("affectedTestFiles：import 反向闭包只含受影响测试（传递依赖穿透）", () => {
    const files: ScriptFileInput[] = [
      { path: "scripts/a.ts", content: "export const a = 1;\n" },
      { path: "scripts/a.test.ts", content: 'import { a } from "./a.ts";\n' },
      { path: "scripts/b.ts", content: 'import { a } from "./a.ts";\nexport const b = a;\n' },
      { path: "scripts/b.test.ts", content: 'import { b } from "./b.ts";\n' },
      { path: "scripts/c.ts", content: "export const c = 1;\n" },
      { path: "scripts/c.test.ts", content: 'import { c } from "./c.ts";\n' },
    ];
    expect(affectedTestFiles(["scripts/a.ts"], files)).toEqual([
      "scripts/a.test.ts",
      "scripts/b.test.ts",
    ]);
    expect(affectedTestFiles(["scripts/c.test.ts"], files)).toEqual(["scripts/c.test.ts"]);
    expect(affectedTestFiles(["scripts/c.ts"], files)).toEqual(["scripts/c.test.ts"]);
    expect(affectedTestFiles(["scripts/unknown.ts"], files)).toEqual([]);
    const spawnStyle: ScriptFileInput[] = [
      { path: "scripts/d.ts", content: "export const d = 1;\n" },
      {
        path: "scripts/d.test.ts",
        content: 'const script = gateScript("d.ts");\n',
      },
    ];
    expect(affectedTestFiles(["scripts/d.ts"], spawnStyle)).toEqual(["scripts/d.test.ts"]);
  });

  it("resolveScopedBunTest：全量/非 scripts/非 ts 改动保守全量，无受影响测试则跳过", () => {
    const files: ScriptFileInput[] = [
      { path: "scripts/a.ts", content: "export const a = 1;\n" },
      { path: "scripts/a.test.ts", content: 'import { a } from "./a.ts";\n' },
      { path: "scripts/orphan.ts", content: "export const o = 1;\n" },
    ];
    expect(resolveScopedBunTest(["scripts/a.ts"], files, true)).toEqual([
      "bun",
      "test",
      "--parallel",
      "scripts/",
    ]);
    expect(resolveScopedBunTest(["package.json"], files, false)).toEqual([
      "bun",
      "test",
      "--parallel",
      "scripts/",
    ]);
    expect(resolveScopedBunTest(["scripts/check.sh"], files, false)).toEqual([
      "bun",
      "test",
      "--parallel",
      "scripts/",
    ]);
    expect(resolveScopedBunTest(["scripts/a.ts"], files, false)).toEqual([
      "bun",
      "test",
      "--parallel",
      "scripts/a.test.ts",
    ]);
    expect(resolveScopedBunTest(["scripts/orphan.ts"], files, false)).toBeNull();
    expect(resolveScopedBunTest([], files, false)).toBeNull();
  });

  it("--only bun-test-scripts：按当前变动定向执行并通过（干净树则跳过）", () => {
    if (process.env.CHECK_GATE_BUN_TEST_RUNNING === "1") {
      expect(process.env.CHECK_GATE_BUN_TEST_RUNNING).toBe("1");
      return;
    }
    const result = runRunner(["--only", "bun-test-scripts"]);
    expect(result.status, `--only bun-test-scripts 应通过：${result.stdout ?? ""}`).toBe(0);
    expect(result.stdout ?? "").toContain("bun-test-scripts");
  }, 180_000);

  it("partitionLanes：cargo 车道只含登记 lane=cargo 的门且保持登记序", () => {
    const picked = GATE_MOUNTS.filter((entry) =>
      ["vue-tsc-scripts", "clippy", "oxlint", "cargo-fmt", "rustdoc-infra"].includes(entry.id),
    );
    const { parallel, cargo } = partitionLanes(picked);
    expect(parallel.map((entry) => entry.id)).toEqual(["vue-tsc-scripts", "oxlint"]);
    expect(cargo.map((entry) => entry.id)).toEqual(["clippy", "cargo-fmt", "rustdoc-infra"]);
  });
});
