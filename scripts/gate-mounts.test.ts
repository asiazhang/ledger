import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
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
  return GATE_MOUNTS.flatMap((entry) =>
    entry.hosts.filter((h) => h.file === file).map((h) => h.prefix),
  );
}

describe("守门挂载登记（删除即变红，issue #1682）", () => {
  it("登记结构不变量：名称与 id 唯一、每条有触发桶与可派发命令", () => {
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
      expect(entry.command.length, `执行命令为空（编排器无从执行）：${entry.name}`).toBeGreaterThan(
        0,
      );
      for (const token of entry.command) {
        expect(token.trim(), `命令参数为空：${entry.name}`).not.toBe("");
        expect(
          token.includes(" "),
          `命令参数含空格（argv 已拆分，含空格会拼错）：${entry.name}`,
        ).toBe(false);
      }
      if (entry.lane === "cargo") {
        expect(entry.cwd, `cargo 车道门必须锁定 backend 工作目录：${entry.name}`).toBe("backend");
      }
    }
    expect(
      GATE_MOUNTS.filter((entry) => entry.lane === "cargo")
        .map((entry) => entry.id)
        .sort(),
      "cargo 串行车道成员集变化（增删车道门须同步编排器与本文预期）",
    ).toEqual([
      "cargo-check-app-core",
      "cargo-check-app-core-api-server",
      "cargo-check-app-core-local-agent",
      "cargo-check-infra",
      "cargo-fmt",
      "clippy",
      "rustdoc-infra",
    ]);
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

  it("CI select 选跑接线：六 job needs 与 always 兜底、两拆分 job 门级守卫与登记全等（删任一即红，issue #2394）", () => {
    const content = readHost(CI_WORKFLOW_FILE);
    const jobs = ciJobBlocks(content);
    expect(jobs.get("select"), "CI 缺 select job（删选择器 job 即红）").toBeDefined();
    expect(content.includes("scripts/change-scope.ts"), "select job 未跑变更选择器").toBe(true);
    expect(content.includes("--base"), "select job 未以 --base 取 PR 基准").toBe(true);
    expect(content.includes("--all"), "select job 未保留 --all 全量路径").toBe(true);
    expect(
      content.includes("github.event.before"),
      "push 事件未以 before sha 增量选跑（#2665 G4）",
    ).toBe(true);
    expect(content.includes('"$EVENT_NAME" = "push"'), "select job 缺 push 分支（#2665 G4）").toBe(
      true,
    );
    expect(
      content.includes('EVENT_NAME === "push"') && content.includes('"backend"'),
      "push 仅 backend 桶强制入选未接线（#2665 G4）",
    ).toBe(true);
    expect(content.includes("GITHUB_STEP_SUMMARY"), "select job 未写 job summary").toBe(true);
    expect(
      content.includes("run: pnpm install --frozen-lockfile"),
      "gates job 缺显式依赖安装（bun 门引用 node_modules，删本步即在 CI 缺模块/超时）",
    ).toBe(true);
    for (const outputKey of [
      "full",
      "frontend",
      "backend",
      "backend-changed",
      "scripts",
      "docs",
      "ci",
      "gates",
      "nsh-ui",
    ]) {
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
      frontend: [
        "needs.select.outputs.frontend",
        "needs.select.outputs.scripts",
        "needs.select.outputs.nsh-ui",
      ],
      backend: ["needs.select.outputs.backend"],
      "backend-lint": ["needs.select.outputs.backend"],
      gates: ["needs.select.outputs.docs"],
      "nsh-ui": ["needs.select.outputs.nsh-ui", "needs.select.outputs.backend-changed"],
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
    const ciMounts = GATE_MOUNTS.flatMap((entry) =>
      entry.hosts
        .filter((h) => h.file === CI_WORKFLOW_FILE)
        .map((h) => ({ id: entry.id, prefix: h.prefix })),
    );
    const jobLevelOnly = new Set([
      "clippy",
      "cargo-check-infra",
      "cargo-check-app-core",
      "cargo-check-app-core-api-server",
      "cargo-check-app-core-local-agent",
      "cargo-fmt",
      "rustdoc-infra",
      "nsh-cargo-fmt",
      "nsh-clippy",
      "nsh-check",
    ]);
    const expectedGuardedIds = [
      ...new Set(ciMounts.map((mount) => mount.id).filter((id) => !jobLevelOnly.has(id))),
    ].sort();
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
      "frontend+gates 门级守卫 id 集与登记 CI 守卫集（扣除 backend-lint/nsh-ui job 级守卫）不一致",
    ).toEqual(expectedGuardedIds);
  });

  it("backend job 走 test-exec、backend-lint 走定向 clippy、push 仅 backend 全量、镜像预装 bun（删接线即红，issue #2670/#2665 G4）", () => {
    const content = readHost(CI_WORKFLOW_FILE);
    const jobs = ciJobBlocks(content);
    const backendRuns = (jobs.get("backend")?.steps ?? []).map((s) => s.runLine);
    expect(
      backendRuns.some((line) => line.startsWith("run: bun scripts/test-exec.ts run")),
      "backend job 未接入 scripts/test-exec.ts run（删 test-exec 接线即红）",
    ).toBe(true);
    const lintRuns = (jobs.get("backend-lint")?.steps ?? []).map((s) => s.runLine);
    expect(
      lintRuns.some((line) => line.startsWith("run: bun scripts/affected-packages.ts clippy")),
      "backend-lint 未接入定向 clippy 脚本（删 clippyArgvForPaths 接线即红）",
    ).toBe(true);
    expect(
      content.includes("BEFORE_SHA") && content.includes("github.event.before"),
      "push 未按 before sha 增量选跑（裁决修订：仅 backend 桶全量，其余桶增量，#2665 G4）",
    ).toBe(true);
    const clippy = GATE_MOUNTS.find((entry) => entry.id === "clippy");
    expect(mountOf(clippy as GateMount, CI_WORKFLOW_FILE)?.prefix).toBe(
      "run: bun scripts/affected-packages.ts clippy",
    );
    const testExec = GATE_MOUNTS.find((entry) => entry.id === "test-exec-check");
    const testExecPrefixes = (testExec?.hosts ?? []).map((h) => h.prefix);
    expect(testExecPrefixes, "test-exec-check 门缺 gates job check 宿主").toContain(
      "run: bun scripts/test-exec.ts check",
    );
    expect(testExecPrefixes, "test-exec-check 门缺 backend job run 宿主").toContain(
      "run: bun scripts/test-exec.ts run",
    );
    const dockerfile = readHost(".github/docker/backend-ci.Dockerfile");
    expect(dockerfile, "镜像未预装锁版 bun 1.5.0").toContain("bun-v1.5.0");
    expect(dockerfile, "镜像未校验 bun 版本").toContain("bun --version");
    expect(dockerfile.toLowerCase(), "镜像不得预装 nextest").not.toContain("nextest");
  });

  it("NSH-only 发布轨、镜像 GTK4 依赖与 ledger-native 门禁接线（删接线即红，issue #2712）", () => {
    const content = readHost(CI_WORKFLOW_FILE);
    const jobs = ciJobBlocks(content);
    const dockerfile = readHost(".github/docker/backend-ci.Dockerfile");
    for (const pkg of [
      "libgtk-4-dev",
      "libdbus-1-dev",
      "libjson-glib-dev",
      "libsqlite3-dev",
      "libfontconfig1-dev",
      "libx11-dev",
    ]) {
      expect(dockerfile, `镜像未预装 NSH GTK4 依赖 ${pkg}`).toContain(pkg);
    }
    const ciImage = readHost(".github/workflows/ci-image.yml");
    for (const pc of ["gtk4", "dbus-1", "json-glib-1.0", "sqlite3", "fontconfig", "x11"]) {
      expect(ciImage, `ci-image 冒烟校验未包含 ${pc}`).toContain(pc);
    }
    expect(jobs.get("release"), "build.yml 不得保留 Tauri release job").toBeUndefined();
    expect(jobs.get("nsh-release"), "build.yml 缺 nsh-release job").toBeDefined();
    expect(content, "publish 不得再生成 Tauri latest.json").not.toContain(
      "generate-update-manifest.ts",
    );
    const publishBlock = /^ {2}publish:\n([\s\S]*?)(?=^ {2}[A-Za-z_]|(?![\s\S]))/m.exec(
      content,
    )?.[1];
    expect(publishBlock, "build.yml 缺 publish job").toBeDefined();
    expect(publishBlock ?? "", "publish 应只依赖 nsh-release").toMatch(
      /^ {4}needs:\s*nsh-release\s*$/m,
    );
    const nshCargoFmt = GATE_MOUNTS.find((entry) => entry.id === "nsh-cargo-fmt");
    const nshClippy = GATE_MOUNTS.find((entry) => entry.id === "nsh-clippy");
    const fmtPrefix = mountOf(nshCargoFmt as GateMount, CI_WORKFLOW_FILE)?.prefix ?? "";
    const clippyPrefix = mountOf(nshClippy as GateMount, CI_WORKFLOW_FILE)?.prefix ?? "";
    const nshUiRuns = (jobs.get("nsh-ui")?.steps ?? []).map((s) => s.runLine);
    expect(
      fmtPrefix !== "" && nshUiRuns.some((line) => line.startsWith(fmtPrefix)),
      "nsh-ui job 缺 ledger-native cargo fmt 门禁",
    ).toBe(true);
    expect(
      clippyPrefix !== "" && nshUiRuns.some((line) => line.startsWith(clippyPrefix)),
      "nsh-ui job 缺 ledger-native cargo clippy 门禁",
    ).toBe(true);
    const nshUiBlock = /^ {2}nsh-ui:\n([\s\S]*?)(?=^ {2}[A-Za-z_]|(?![\s\S]))/m.exec(content)?.[1];
    expect(
      nshUiBlock ?? "",
      "nsh-ui clippy 步骤应限定 working-directory 为 ext/ledger-native",
    ).toMatch(
      /working-directory:\s*ext\/ledger-native\s*\n\s*run:\s*cargo clippy --workspace --all-targets -- -D warnings/,
    );
  });

  it("echo 展示行与注释行结构上不可能命中挂载（行首前缀判定，#1112 假绿教训）", () => {
    const invocation = "bun scripts/check-frontend-structure.ts";
    expect(mounted(`echo "▶ 前端结构守门 (${invocation})"`, invocation)).toBe(false);
    expect(mounted(`# ${invocation}`, invocation)).toBe(false);
    expect(mounted(`  ${invocation}  `, invocation)).toBe(true);
  });
});
