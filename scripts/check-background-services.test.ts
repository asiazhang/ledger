import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BOOT_WIRING,
  DEMO_BOOK_GUARD_TOKEN,
  GUARDED_NAMES,
  LANE_EXECUTOR_TOKEN,
  LANE_FILES,
  LANE_PROD_EXECUTOR_TOKEN,
  LANE_SCHEDULER_REL,
  LANE_WIRE_TOKEN,
  ORCHESTRATOR_FILE,
  ORCHESTRATOR_FN,
  checkDemoBookGuard,
} from "../scripts/check-background-services.ts";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-background-services.ts");
const run = (args: string[]) => runGateScript(script, args);

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const orchestratorPaired = `pub fn ${ORCHESTRATOR_FN}(&self) {
    ledger_backup::start_scheduler_with(ctx);
    ledger_sync_engine::start_triggers_with(ctx);
    ledger_market_sync::start_history_backfill_with(ctx);
    ledger_market_sync::start_daily_price_refresh_with(ctx);
    ledger_market_sync::start_daily_fx_sync_with(ctx);
}
`;

const bootWiring = `pub fn run() {
    bootstrap_runtime_hooks();
}
`;

const laneSpawnerStub = `fn lane_spawner() {
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn(task);
    }
}
`;

const coreHooks = `pub fn bootstrap_runtime_hooks() {
    backup::install_after_commit_hook();
    scheduled_transactions::auto_run::register_after_occurrence_hook(backup::occurrence_dirty_hook);
    backup::register_catch_up_hook(scheduled_transactions::auto_run::catch_up_hook);
}
`;

function makeFixture(overrides: Record<string, string> = {}): string[] {
  const root = mkdtempSync(join(tmpdir(), "check-background-services-"));
  tempDirs.push(root);
  const namesByPath = new Map<string, string[]>();
  for (const guarded of GUARDED_NAMES) {
    for (const path of guarded.wholeFile) {
      namesByPath.set(path, [...(namesByPath.get(path) ?? []), guarded.name]);
    }
  }
  for (const [relPath, names] of namesByPath) {
    const abs = join(root, relPath);
    mkdirSync(join(abs, ".."), { recursive: true });
    const laneWire = (LANE_FILES as readonly string[]).includes(relPath)
      ? `lane::start_daily_lane(ctx, &SPAWNED, timings, round);\n`
      : "";
    writeFileSync(abs, `pub use crate::x::{${names.join(", ")}}; // 再导出桩\n${laneWire}`);
  }
  const files: Record<string, string> = {
    [ORCHESTRATOR_FILE]: bootWiring + orchestratorPaired + laneSpawnerStub,
    "crates/app-core/src/hooks.rs": coreHooks,
    [LANE_SCHEDULER_REL]:
      "pub fn start_daily_lane(spawner: LaneSpawner) {\n    spawner(Box::pin(task));\n    tokio::time::sleep(std::time::Duration::from_millis(1)).await;\n}\n",
    ...overrides,
  };
  for (const [relPath, content] of Object.entries(files)) {
    const file = join(root, relPath);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, content);
  }
  return [root];
}

describe("check-background-services（后台服务成对拉起守门，issue #961）", () => {
  it("真实仓库默认通过：生产调用收敛于唯一编排点", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain(ORCHESTRATOR_FN);
    expect(r.output).toContain(`受守入口 ${GUARDED_NAMES.length} 个`);
  });

  it("夹具成对形态通过", () => {
    const r = run(makeFixture());
    expect(r.status).toBe(0);
    expect(r.output).toContain("零脱离");
  });

  it("新加入口只调其中一个 → 失败并定位文件行号（验收判据）", () => {
    const args = makeFixture({
      "crates/backup/src/extra.rs": "pub fn restart() { start_scheduler_with(ctx); }\n",
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crates/backup/src/extra.rs:1");
    expect(r.output).toContain("start_scheduler_with");
  });

  it("非白名单文件的文档注释提及标识符不误报（掩码边界）", () => {
    const args = makeFixture({
      "crates/app-core/src/extra.rs":
        "// 经 start_core_background_services 拉起 start_scheduler_with 与 start_triggers_with。\npub fn resume() {}\n",
    });
    const r = run(args);
    expect(r.status).toBe(0);
  });

  it("编排点函数体缺一侧 → 成组性破坏报红", () => {
    const args = makeFixture({
      [ORCHESTRATOR_FILE]: `pub fn ${ORCHESTRATOR_FN}(&self) {\n    start_scheduler_with(ctx);\n}\n`,
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("成组性破坏");
    expect(r.output).toContain("start_triggers_with");
  });

  it("删除编排点函数 → 报红（删除即变红）", () => {
    const args = makeFixture({ [ORCHESTRATOR_FILE]: "pub fn unrelated() {}\n" });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("唯一编排点缺失");
  });

  it("编排点所在文件的函数体外调用 → 报红（单点限定函数体）", () => {
    const args = makeFixture({
      [ORCHESTRATOR_FILE]: `${bootWiring}${orchestratorPaired}fn sneaky() {\n    start_triggers_with(ctx);\n}\n`,
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("脱离唯一编排点");
  });

  it("直接调 start_sync_scheduler_with 绕过分平台门 → 报红", () => {
    const args = makeFixture({
      "crates/app-core/src/extra.rs":
        "pub fn resume() {\n    start_sync_scheduler_with(ctx, timings);\n}\n",
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("start_sync_scheduler_with");
    expect(r.output).toContain("绕过分平台门");
  });

  it("编排点函数体内调 start_sync_scheduler_with → 同样报红", () => {
    const args = makeFixture({
      [ORCHESTRATOR_FILE]: `${bootWiring}pub fn ${ORCHESTRATOR_FN}(&self) {\n    start_scheduler_with(ctx);\n    start_triggers_with(ctx);\n    start_sync_scheduler_with(ctx, timings);\n}\n`,
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("start_sync_scheduler_with");
  });

  it("白名单条目文件缺失 → 清单漂移报红（fail loud）", () => {
    const root = mkdtempSync(join(tmpdir(), "check-background-services-"));
    tempDirs.push(root);
    const orchestrator = join(root, ORCHESTRATOR_FILE);
    mkdirSync(join(orchestrator, ".."), { recursive: true });
    writeFileSync(orchestrator, orchestratorPaired);
    const r = run([root]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("白名单条目缺失");
  });

  it("启动接线明细注入摘要（issue #1088 提交点后置动作注册）", () => {
    const r = run(makeFixture());
    expect(r.status).toBe(0);
    expect(r.output).toContain(`启动接线 ${BOOT_WIRING.length} 项已接线`);
  });

  it("删除启动接线 → 报红", () => {
    const args = makeFixture({
      [ORCHESTRATOR_FILE]: orchestratorPaired,
      "crates/app-core/src/hooks.rs": "",
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("启动接线缺失");
    for (const wiring of BOOT_WIRING) {
      expect(r.output).toContain(wiring.name);
    }
  });

  it("车道改回自建线程 → 车道执行器守门报红", () => {
    const lane = LANE_FILES[0];
    const srcArg = makeFixture({
      [lane]:
        "pub fn start_history_backfill_with() {\n    std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_secs(1)); });\n}\n",
    });
    const r = run(srcArg);
    expect(r.status).toBe(1);
    expect(r.output).toContain("车道回归自建线程");
    expect(r.output).toContain("thread::spawn");
  });

  it("车道文件删掉共享调度循环接线 → 报红", () => {
    const lane = LANE_FILES[1];
    const srcArg = makeFixture({
      [lane]: "use crate::lane::start_daily_lane;\npub fn start_daily_price_refresh_with() {}\n",
    });
    const r = run(srcArg);
    expect(r.status).toBe(1);
    expect(r.output).toContain("车道调度接线缺失");
    expect(r.output).toContain(LANE_WIRE_TOKEN);
  });

  it("调度循环单点删掉异步执行器接线 → 报红", () => {
    const srcArg = makeFixture({
      [LANE_SCHEDULER_REL]: "pub fn start_daily_lane() {}\n",
    });
    const r = run(srcArg);
    expect(r.status).toBe(1);
    expect(r.output).toContain("调度循环执行器接线缺失");
    expect(r.output).toContain(LANE_EXECUTOR_TOKEN);
  });

  it("壳层 lane_spawner 删掉 Handle::spawn → 报红", () => {
    const srcArg = makeFixture({
      [ORCHESTRATOR_FILE]: bootWiring + orchestratorPaired,
    });
    const r = run(srcArg);
    expect(r.status).toBe(1);
    expect(r.output).toContain("车道生产执行器接线缺失");
    expect(r.output).toContain(LANE_PROD_EXECUTOR_TOKEN);
  });

  it("演示本后台排除守卫删除即红", () => {
    const guarded = `pub fn ${ORCHESTRATOR_FN}(&self) {
    if !${DEMO_BOOK_GUARD_TOKEN} {
        ledger_backup::start_scheduler_with(ctx);
        ledger_sync_engine::start_triggers_with(ctx);
    }
}
`;
    const unguarded = `pub fn ${ORCHESTRATOR_FN}(&self) {
    ledger_backup::start_scheduler_with(ctx);
    ledger_sync_engine::start_triggers_with(ctx);
}
`;
    expect(checkDemoBookGuard(makeFixture({ [ORCHESTRATOR_FILE]: guarded })[0])).toEqual([]);
    expect(checkDemoBookGuard(makeFixture({ [ORCHESTRATOR_FILE]: unguarded })[0]).length).toBe(1);
    const halfGuarded = `pub fn ${ORCHESTRATOR_FN}(&self) {
    ledger_backup::start_scheduler_with(ctx);
    if !${DEMO_BOOK_GUARD_TOKEN} {
        ledger_sync_engine::start_triggers_with(ctx);
    }
}
`;
    expect(checkDemoBookGuard(makeFixture({ [ORCHESTRATOR_FILE]: halfGuarded })[0]).length).toBe(1);
  });

  it("target/ 内构建产物命中不参与扫描", () => {
    const args = makeFixture({
      "target/debug/build/generated.rs": "pub fn generated() { start_triggers_with(); }\n",
    });
    const r = run(args);
    expect(r.status).toBe(0);
  });
});
