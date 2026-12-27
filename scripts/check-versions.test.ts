import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-versions.ts");
const run = (args: string[] = []) => runGateScript(script, args);

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const DEFAULT_FILES: Record<string, string | null> = {
  "package.json": JSON.stringify(
    { name: "ledger", version: "1.2.3", packageManager: "pnpm@12.1.0" },
    null,
    2,
  ),
  "src-tauri/tauri.conf.json": JSON.stringify(
    { productName: "OpenLedger", version: "1.2.3" },
    null,
    2,
  ),
  "src-tauri/Cargo.toml": [
    "[package]",
    'name = "tauri-app"',
    'version = "1.2.3"',
    "",
    "[dependencies]",
    'serde = { version = "1" }',
  ].join("\n"),
  "apps/nsh-ui/nsh.json": JSON.stringify({ name: "Ledger", version: "1.2.3" }, null, 2),
  "scripts/check.sh": '#!/bin/sh\necho "请安装 bun（CI 固定 1.5.0）后重试"\n',
  "scripts/test.sh": '#!/bin/sh\necho "请安装 bun（CI 固定 1.5.0）后重试"\n',
  ".github/workflows/build.yml": [
    "name: Build",
    "jobs:",
    "  frontend:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: pnpm/setup@v3",
    "        with:",
    "          require-lockfile: true",
    "      - uses: oven-sh/setup-bun@v2",
    "        with:",
    "          bun-version: 1.5.0",
  ].join("\n"),
};

function makeFixture(files: Record<string, string | null> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "check-versions-"));
  tempDirs.push(dir);
  const all: Record<string, string | null> = { ...DEFAULT_FILES, ...files };
  for (const [name, content] of Object.entries(all)) {
    if (content === null) continue;
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

describe("check-versions（版本元数据一致性守门，issue #1957）", () => {
  it("默认校验本仓（门槛路径）：四处版本一致全绿", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.output).toContain("版本元数据一致");
    expect(r.output).toContain(
      "package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml / apps/nsh-ui/nsh.json",
    );
  });

  it("夹具四处一致全绿（位置参数指向夹具根）", () => {
    const r = run([makeFixture()]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("1.2.3");
  });

  it("tauri.conf.json 漂移即红，并列出四处取值", () => {
    const dir = makeFixture({
      "src-tauri/tauri.conf.json": JSON.stringify({ version: "1.2.4" }, null, 2),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("版本号不一致");
    expect(r.output).toContain("src-tauri/tauri.conf.json=1.2.4");
    expect(r.output).toContain("package.json=1.2.3");
    expect(r.output).toContain("apps/nsh-ui/nsh.json=1.2.3");
  });

  it("apps/nsh-ui/nsh.json 漂移即红，并列出其取值", () => {
    const dir = makeFixture({
      "apps/nsh-ui/nsh.json": JSON.stringify({ name: "Ledger", version: "9.9.9" }, null, 2),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("版本号不一致");
    expect(r.output).toContain("apps/nsh-ui/nsh.json=9.9.9");
    expect(r.output).toContain("package.json=1.2.3");
  });

  it("apps/nsh-ui/nsh.json 缺失即红并指名缺失文件", () => {
    const dir = makeFixture({ "apps/nsh-ui/nsh.json": null });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("apps/nsh-ui/nsh.json：文件不存在");
  });

  it("Cargo.toml 漂移即红（覆盖 cargo 解析腿：依赖区 version 不参与判定）", () => {
    const dir = makeFixture({
      "src-tauri/Cargo.toml": [
        "[package]",
        'name = "tauri-app"',
        'version = "1.2.0"',
        "",
        "[dependencies]",
        'serde = { version = "1.2.3" }',
      ].join("\n"),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("src-tauri/Cargo.toml=1.2.0");
  });

  it("文件缺失即红并指名缺失文件（fail loud，不静默跳过）", () => {
    const dir = makeFixture({ "src-tauri/tauri.conf.json": null });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("src-tauri/tauri.conf.json：文件不存在");
  });

  it("version 字段读不出即红（不按空值放行）", () => {
    const dir = makeFixture({
      "package.json": JSON.stringify({ name: "ledger", packageManager: "pnpm@12.1.0" }, null, 2),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("package.json：读不出顶层 version 字段");
  });
});

describe("check-versions（工具链与锁文件对齐守门，issue #2234）", () => {
  it("packageManager 缺失即红", () => {
    const dir = makeFixture({
      "package.json": JSON.stringify({ name: "ledger", version: "1.2.3" }, null, 2),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("packageManager");
  });

  it("packageManager 使用 semver 范围或非精确 pnpm@x.y.z 即红", () => {
    for (const bad of ["pnpm@^12.1.0", "pnpm@~12.1.0", "pnpm@12.x", "pnpm@12.1", "npm@10.0.0"]) {
      const dir = makeFixture({
        "package.json": JSON.stringify(
          { name: "ledger", version: "1.2.3", packageManager: bad },
          null,
          2,
        ),
      });
      const r = run([dir]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("packageManager");
      expect(r.output).toContain(bad);
    }
  });

  it("scripts/check.sh 与 scripts/test.sh 的 bun 固定版本不一致即红", () => {
    const dir = makeFixture({
      "scripts/test.sh": '#!/bin/sh\necho "请安装 bun（CI 固定 1.4.5）后重试"\n',
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("scripts/test.sh");
    expect(r.output).toContain("1.5.0");
    expect(r.output).toContain("1.4.5");
  });

  it("scripts/check.sh 缺少 CI 固定 bun 版本声明即红", () => {
    const dir = makeFixture({
      "scripts/check.sh": '#!/bin/sh\necho "missing version"\n',
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("scripts/check.sh");
  });

  it("workflow 中 bun-version 与 scripts/check.sh 不一致即红", () => {
    const dir = makeFixture({
      ".github/workflows/build.yml": [
        "name: Build",
        "jobs:",
        "  frontend:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: pnpm/setup@v3",
        "        with:",
        "          require-lockfile: true",
        "      - uses: oven-sh/setup-bun@v2",
        "        with:",
        "          bun-version: 1.4.3",
      ].join("\n"),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain(".github/workflows/build.yml");
    expect(r.output).toContain("bun-version");
    expect(r.output).toContain("1.4.3");
  });

  it("workflow 中 setup-bun 步骤缺少 bun-version 即红", () => {
    const dir = makeFixture({
      ".github/workflows/build.yml": [
        "name: Build",
        "jobs:",
        "  frontend:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: pnpm/setup@v3",
        "        with:",
        "          require-lockfile: true",
        "      - uses: oven-sh/setup-bun@v2",
      ].join("\n"),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain(".github/workflows/build.yml");
    expect(r.output).toContain("bun-version");
  });

  it("workflow 中 pnpm/setup 缺少 require-lockfile: true 即红", () => {
    for (const stepYaml of [
      "      - uses: pnpm/setup@v3",
      "      - uses: pnpm/setup@v3\n        with:\n          require-lockfile: false",
    ]) {
      const dir = makeFixture({
        ".github/workflows/build.yml": [
          "name: Build",
          "jobs:",
          "  frontend:",
          "    runs-on: ubuntu-latest",
          "    steps:",
          stepYaml,
          "      - uses: oven-sh/setup-bun@v2",
          "        with:",
          "          bun-version: 1.5.0",
        ].join("\n"),
      });
      const r = run([dir]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("require-lockfile: true");
    }
  });

  it("workflow 中显式 pnpm install 未带 --frozen-lockfile 即红", () => {
    for (const runCmd of [
      "pnpm install",
      "pnpm build && pnpm install --prod",
      "|\n          pnpm install\n          pnpm run build",
    ]) {
      const dir = makeFixture({
        ".github/workflows/build.yml": [
          "name: Build",
          "jobs:",
          "  frontend:",
          "    runs-on: ubuntu-latest",
          "    steps:",
          "      - uses: pnpm/setup@v3",
          "        with:",
          "          require-lockfile: true",
          "      - uses: oven-sh/setup-bun@v2",
          "        with:",
          "          bun-version: 1.5.0",
          `      - run: ${runCmd}`,
        ].join("\n"),
      });
      const r = run([dir]);
      expect(r.status).toBe(1);
      expect(r.output).toContain("--frozen-lockfile");
    }
  });

  it("workflow 中显式 pnpm install --frozen-lockfile 与注释/非 install 子命令均绿", () => {
    const dir = makeFixture({
      ".github/workflows/build.yml": [
        "name: Build",
        "jobs:",
        "  frontend:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: pnpm/setup@v3",
        "        with:",
        "          require-lockfile: true",
        "      - uses: oven-sh/setup-bun@v2",
        "        with:",
        "          bun-version: 1.5.0",
        "      - run: |",
        "          # pnpm install",
        "          pnpm install --frozen-lockfile",
        "          pnpm exec some-tool install",
      ].join("\n"),
    });
    const r = run([dir]);
    expect(r.status).toBe(0);
  });
});
