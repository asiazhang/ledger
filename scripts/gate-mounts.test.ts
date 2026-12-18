import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CHECK_SH_FILE,
  CI_NON_GATE_RUNS,
  CI_WORKFLOW_FILE,
  GATE_BUCKETS,
  GATE_MOUNTS,
  type GateHostFile,
  type GateMount,
} from "./gate-mounts.ts";

const repoRoot = process.cwd();

function readHost(file: string): string {
  return readFileSync(join(repoRoot, file), "utf8");
}

function mounted(line: string, prefix: string): boolean {
  const t = line.trim();
  return t !== "" && !t.startsWith("#") && t.startsWith(prefix);
}

function mountOf(
  entry: GateMount,
  file: GateHostFile,
): { prefix: string; where: string } | undefined {
  return entry.hosts.find((h) => h.file === file);
}

interface GuardedGateLine {
  readonly id: string;
  readonly command: string;
}

function guardedGateLines(content: string): GuardedGateLine[] {
  const pattern = /^gate_selected\s+(\S+)\s+"[^"]*"\s+&&\s+(.+)$/;
  const out: GuardedGateLine[] = [];
  for (const raw of content.split("\n")) {
    const t = raw.trim();
    if (!t.startsWith("gate_selected ")) continue;
    const match = pattern.exec(t);
    out.push(
      match === null ? { id: "", command: t } : { id: match[1] ?? "", command: match[2] ?? "" },
    );
  }
  return out;
}

function ciRunLinesByJob(content: string): Map<string, string[]> {
  const jobs = new Map<string, string[]>();
  let inJobs = false;
  let current = "";
  for (const raw of content.split("\n")) {
    if (raw === "jobs:") {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    const jobMatch = /^ {2}([A-Za-z_][A-Za-z0-9_-]*):\s*$/.exec(raw);
    if (jobMatch !== null) {
      current = jobMatch[1] ?? "";
      jobs.set(current, []);
      continue;
    }
    if (current === "") continue;
    const withoutDecoration = raw.trim().replace(/^- /, "");
    if (!withoutDecoration.startsWith("run:")) continue;
    const value = withoutDecoration.slice("run:".length).trim();
    if (value === "" || value.startsWith("|") || value.startsWith(">")) continue;
    jobs.get(current)?.push(withoutDecoration);
  }
  return jobs;
}

interface CiStepBlock {
  readonly ifLine: string;
  readonly runLine: string;
}

interface CiJobBlock {
  readonly ifLine: string;
  readonly needsSelect: boolean;
  readonly steps: CiStepBlock[];
}

function ciJobBlocks(content: string): Map<string, CiJobBlock> {
  const jobs = new Map<string, { ifLine: string; needsSelect: boolean; steps: CiStepBlock[] }>();
  let inJobs = false;
  let current = "";
  let step: { ifLine: string; runLine: string } | null = null;
  const flushStep = (): void => {
    if (current !== "" && step !== null) jobs.get(current)?.steps.push(step);
    step = null;
  };
  for (const raw of content.split("\n")) {
    if (raw === "jobs:") {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    const jobMatch = /^ {2}([A-Za-z_][A-Za-z0-9_-]*):\s*$/.exec(raw);
    if (jobMatch !== null) {
      flushStep();
      current = jobMatch[1] ?? "";
      jobs.set(current, { ifLine: "", needsSelect: false, steps: [] });
      continue;
    }
    if (current === "") continue;
    const job = jobs.get(current);
    if (job === undefined) continue;
    if (/^ {4}needs:\s*select\s*$/.test(raw)) job.needsSelect = true;
    const jobIf = /^ {4}if:\s*(.+)$/.exec(raw);
    if (jobIf !== null && step === null) job.ifLine = jobIf[1] ?? "";
    if (/^ {6}- /.test(raw)) {
      flushStep();
      step = { ifLine: "", runLine: "" };
      const dashRun = /^- run:\s*(.+)$/.exec(raw.trim());
      if (dashRun !== null) step.runLine = `run: ${dashRun[1] ?? ""}`;
      continue;
    }
    if (step === null) continue;
    const stepIf = /^ {8}if:\s*(.+)$/.exec(raw);
    if (stepIf !== null) step.ifLine = stepIf[1] ?? "";
    const stepRun = /^ {8}run:\s*(.+)$/.exec(raw);
    if (stepRun !== null) {
      const value = stepRun[1] ?? "";
      step.runLine = value.startsWith("|") || value.startsWith(">") ? "" : `run: ${value}`;
    }
  }
  flushStep();
  return jobs;
}

function prefixesFor(file: GateHostFile): string[] {
  return GATE_MOUNTS.map((entry) => mountOf(entry, file)?.prefix).filter(
    (p): p is string => p !== undefined,
  );
}

describe("守门挂载登记（删除即变红，issue #1682）", () => {
  it("登记结构不变量：名称唯一、每条含 check.sh 宿主与 issue/ADR 出处", () => {
    expect(GATE_MOUNTS.length).toBeGreaterThan(0);
    const names = GATE_MOUNTS.map((entry) => entry.name);
    expect(new Set(names).size, "登记名称必须唯一").toBe(names.length);
    const ids = GATE_MOUNTS.map((entry) => entry.id);
    expect(new Set(ids).size, "登记 id 必须唯一").toBe(ids.length);
    for (const entry of GATE_MOUNTS) {
      expect(entry.id.trim(), `登记 id 为空：${entry.name}`).not.toBe("");
      expect(
        entry.triggers.length,
        `触发桶为空（死门，永远跑不到）：${entry.name}`,
      ).toBeGreaterThan(0);
      for (const trigger of entry.triggers) {
        expect(GATE_BUCKETS.includes(trigger), `未知触发桶 ${trigger}：${entry.name}`).toBe(true);
      }
      expect(entry.refs.trim(), `出处（导航字段）缺失：${entry.name}`).not.toBe("");
      const sh = mountOf(entry, CHECK_SH_FILE);
      expect(sh, `缺 check.sh 宿主声明：${entry.name}`).toBeDefined();
      expect(sh?.prefix.trim(), `check.sh 执行行形态为空：${entry.name}`).not.toBe("");
      expect(sh?.where.trim(), `宿主定位说明为空：${entry.name}`).not.toBe("");
    }
  });

  it("check.sh 守卫执行行 ↔ 登记双向全等（删守卫行即红、删登记条目即红、裸指向执行行即红）", () => {
    const content = readHost(CHECK_SH_FILE);
    const lines = guardedGateLines(content);
    expect(lines.length, "check.sh 守卫行提取为空——守卫结构漂移会让核对空转").toBeGreaterThan(0);
    const guardedIds = lines.map((line) => line.id);
    expect(new Set(guardedIds).size, "check.sh 同一门出现重复守卫行").toBe(guardedIds.length);
    expect(
      [...guardedIds].sort(),
      "check.sh 守卫 id 集与登记 id 集不一致（删守卫行或删登记条目即红）",
    ).toEqual(GATE_MOUNTS.map((entry) => entry.id).sort());
    for (const line of lines) {
      const entry = GATE_MOUNTS.find((candidate) => candidate.id === line.id);
      expect(entry, `守卫行 id 未被登记认领：${line.command}`).toBeDefined();
      const prefix = entry === undefined ? "" : (mountOf(entry, CHECK_SH_FILE)?.prefix ?? "");
      expect(
        prefix !== "" && line.command.startsWith(prefix),
        `守卫行命令形态与登记前缀不一致：${line.id}: ${line.command}`,
      ).toBe(true);
    }
    const prefixes = prefixesFor(CHECK_SH_FILE);
    const unguarded = content
      .split("\n")
      .map((raw) => raw.trim())
      .filter((line) => prefixes.some((prefix) => mounted(line, prefix)));
    expect(
      unguarded.length,
      `check.sh 存在未被守卫包裹的裸执行行（选跑可被绕过）：${unguarded.join("; ")}`,
    ).toBe(0);
  });

  it("CI 步骤 ↔ 登记按宿主投影双向全等（删步骤即红、删登记条目即红）", () => {
    const ciPrefixes = prefixesFor(CI_WORKFLOW_FILE);
    expect(ciPrefixes.length, "CI 宿主零登记——挂载丢失会让本核对空转").toBeGreaterThan(0);
    const jobs = ciRunLinesByJob(readHost(CI_WORKFLOW_FILE));
    const gateJobs = [...jobs.entries()]
      .filter(([, lines]) => lines.some((line) => ciPrefixes.some((p) => line.startsWith(p))))
      .map(([job]) => job);
    expect(gateJobs.length, "CI 无任何门步骤命中登记（登记的 CI 挂载全部丢失）").toBeGreaterThan(0);
    for (const job of gateJobs) {
      for (const line of jobs.get(job) ?? []) {
        const claims = ciPrefixes.filter((prefix) => line.startsWith(prefix));
        if (CI_NON_GATE_RUNS.includes(line)) {
          expect(claims.length, `CI 非门步骤被登记误认领（豁免清单与登记冲突）：${line}`).toBe(0);
          continue;
        }
        expect(claims.length, `CI ${job} 步骤未被任何登记条目认领（删登记条目即红）：${line}`).toBe(
          1,
        );
      }
    }
    const allCiLines = [...jobs.values()].flat();
    for (const entry of GATE_MOUNTS) {
      const prefix = mountOf(entry, CI_WORKFLOW_FILE)?.prefix;
      if (prefix === undefined) continue;
      expect(
        allCiLines.some((line) => line.startsWith(prefix)),
        `登记条目在 CI 无步骤（删宿主挂载即红）：${entry.name}`,
      ).toBe(true);
    }
  });

  it("CI select 选跑接线：五 job needs 与 always 兜底、两拆分 job 门级守卫与登记全等（删任一即红，issue #2394）", () => {
    const content = readHost(CI_WORKFLOW_FILE);
    const jobs = ciJobBlocks(content);
    expect(jobs.get("select"), "CI 缺 select job（删选择器 job 即红）").toBeDefined();
    expect(content.includes("scripts/change-scope.ts"), "select job 未跑变更选择器").toBe(true);
    expect(content.includes("--base"), "select job 未以 --base 取 PR 基准").toBe(true);
    expect(content.includes("--all"), "select job 未保留 --all 全量路径").toBe(true);
    expect(content.includes("GITHUB_STEP_SUMMARY"), "select job 未写 job summary").toBe(true);
    expect(
      content.includes("run: pnpm install --frozen-lockfile"),
      "gates job 缺显式依赖安装（bun 门引用 node_modules，删本步即在 CI 缺模块/超时）",
    ).toBe(true);
    for (const outputKey of ["full", "frontend", "backend", "scripts", "docs", "ci", "gates"]) {
      const mapping = new RegExp(
        `^ {6}${outputKey}: \\$\\{\\{ steps\\.select\\.outputs\\.${outputKey} \\}\\}$`,
        "m",
      );
      expect(
        mapping.test(content),
        `select job 级 outputs 缺 ${outputKey} 转发（删转发即红；只写 GITHUB_OUTPUT 不转发时下游 outputs 全空）`,
      ).toBe(true);
    }
    const bucketTokens: Record<string, readonly string[]> = {
      frontend: ["needs.select.outputs.frontend", "needs.select.outputs.scripts"],
      "frontend-test": ["needs.select.outputs.frontend"],
      backend: ["needs.select.outputs.backend"],
      "backend-lint": ["needs.select.outputs.backend"],
      gates: ["needs.select.outputs.docs"],
    };
    for (const [jobId, tokens] of Object.entries(bucketTokens)) {
      const job = jobs.get(jobId);
      expect(job, `CI 缺 ${jobId} job`).toBeDefined();
      expect(job?.needsSelect, `${jobId} 未 needs: select（选跑结果无法消费）`).toBe(true);
      const ifLine = job?.ifLine ?? "";
      expect(ifLine.includes("always()"), `${jobId} job 级 if 缺 always() 兜底`).toBe(true);
      expect(
        ifLine.includes("needs.select.result != 'success'"),
        `${jobId} job 级 if 缺选择器失败兜底`,
      ).toBe(true);
      expect(
        ifLine.includes("needs.select.outputs.full == 'true'"),
        `${jobId} job 级 if 缺全量包容`,
      ).toBe(true);
      expect(
        ifLine.includes("!startsWith(github.ref, 'refs/tags/')"),
        `${jobId} 丢了 tag 排除（tag 运行集变化即红）`,
      ).toBe(true);
      for (const token of tokens) {
        expect(ifLine.includes(token), `${jobId} job 级 if 缺桶条件 ${token}`).toBe(true);
      }
    }
    const ciMounts = GATE_MOUNTS.flatMap((entry) => {
      const mount = mountOf(entry, CI_WORKFLOW_FILE);
      return mount === undefined ? [] : [{ id: entry.id, prefix: mount.prefix }];
    });
    const backendLintOnly = new Set(["clippy", "cargo-check-infra", "cargo-fmt", "rustdoc-infra"]);
    const expectedGuardedIds = ciMounts
      .map((mount) => mount.id)
      .filter((id) => !backendLintOnly.has(id))
      .sort();
    const guardedIds: string[] = [];
    for (const jobId of ["frontend", "gates"]) {
      for (const step of jobs.get(jobId)?.steps ?? []) {
        if (step.runLine === "") continue;
        if (CI_NON_GATE_RUNS.includes(step.runLine)) {
          expect(
            step.ifLine.includes("needs.select.outputs.frontend"),
            `${jobId} 非门构建步缺前端桶守卫（删守卫即红）`,
          ).toBe(true);
          continue;
        }
        const claims = ciMounts.filter((mount) => step.runLine.startsWith(mount.prefix));
        expect(claims.length, `${jobId} 步骤未被登记认领：${step.runLine}`).toBe(1);
        const gateId = claims[0]?.id ?? "";
        guardedIds.push(gateId);
        expect(
          step.ifLine.includes(`' ${gateId} '`) && step.ifLine.includes("needs.select.result"),
          `${jobId} 门 ${gateId} 缺门级守卫 if（删守卫即红）`,
        ).toBe(true);
      }
    }
    expect(
      [...guardedIds].sort(),
      "frontend+gates 门级守卫 id 集与登记 CI 守卫集（扣除 backend-lint job 级守卫）不一致",
    ).toEqual(expectedGuardedIds);
  });

  it("echo 展示行与注释行结构上不可能命中挂载（行首前缀判定，#1112 假绿教训）", () => {
    const invocation = "bun scripts/check-frontend-structure.ts";
    expect(mounted(`echo "▶ 前端结构守门 (${invocation})"`, invocation)).toBe(false);
    expect(mounted(`# ${invocation}`, invocation)).toBe(false);
    expect(mounted(`  ${invocation}  `, invocation)).toBe(true);
  });
});
