import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CONVERT_CURRENT_CALLERS,
  CRATE_LAYER,
  CRATE_MODULE_TARGETS,
  CRATES,
  EXT_CRATES,
  INFRA_SRC_REL,
  LAYER,
  TRANSACTION_ZONE_ALLOWED_EDGES,
  TRANSACTION_ZONE_BY_DIR,
  WHITELIST,
} from "../scripts/check-structure.ts";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-structure.ts");
const run = (args: readonly string[]) => runGateScript(script, args);

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const STUB = "// 结构守门夹具桩\npub fn stub() {}\n";

const CONVERT_CALL_STUB =
  "// 当期入口调用方闭集夹具桩\n" +
  "pub fn read_path_sum() -> i64 {\n" +
  '    amount::convert_to_native_current(conn, 1, "CNY")\n' +
  "}\n";

const shellUse = "use crate::commands::merchants::list_merchants;\npub fn x() {}\n";

interface CrateCase {
  crate: string;
  dir: string;
  libRs: string;
  files: Record<string, string>;
}

const INFRA_TEST_UTILS_GATE = '#[cfg(any(test, feature = "test-utils"))]\n#[doc(hidden)]\n';

const INFRA_CASE: CrateCase = {
  crate: "ledger-infra",
  dir: "crates/infra",
  libRs:
    "pub mod boot;\npub mod db;\npub mod error;\n" +
    INFRA_TEST_UTILS_GATE +
    "pub mod test_utils;\n",
  files: {
    "boot/mod.rs": STUB,
    "db/mod.rs": STUB,
    "error.rs":
      "pub struct AppError;\n" +
      '#[cfg(feature = "http")]\n' +
      "impl axum::response::IntoResponse for AppError {\n" +
      "    fn into_response(self) -> axum::response::Response {}\n" +
      "}\n",
    "test_utils.rs": STUB,
  },
};

const TRANSACTION_CASE: CrateCase = {
  crate: "ledger-transaction",
  dir: "crates/transaction",
  libRs:
    "pub mod amount;\npub mod command;\npub mod model;\npub mod read;\n" +
    "pub mod seams;\npub mod shared;\npub mod write;\n",
  files: {
    "amount/mod.rs": STUB,
    "command/mod.rs": STUB,
    "model/mod.rs": STUB,
    "read/mod.rs": STUB,
    "seams/mod.rs": STUB,
    "shared/mod.rs": "pub mod search_text;\n",
    "shared/search_text.rs": STUB,
    "write/mod.rs": STUB,
  },
};

const PROTOCOL_CASE: CrateCase = {
  crate: "ledger-sync-protocol",
  dir: "crates/sync-protocol",
  libRs: "pub mod op;\n",
  files: { "op.rs": STUB },
};

function defaultCase(crate: string, dir: string): CrateCase {
  return { crate, dir, libRs: "pub mod core;\n", files: { "core.rs": STUB } };
}

const SPECIAL_CASES = new Map<string, CrateCase>([
  [INFRA_CASE.crate, INFRA_CASE],
  [TRANSACTION_CASE.crate, TRANSACTION_CASE],
  [PROTOCOL_CASE.crate, PROTOCOL_CASE],
]);

const SKELETON_CASES: readonly CrateCase[] = CRATES.filter((crate) => crate.dir !== ".").map(
  (crate) => SPECIAL_CASES.get(crate.name) ?? defaultCase(crate.name, crate.dir),
);

function accountsCase(files: Record<string, string> = {}, libRs = "pub mod core;\n"): CrateCase {
  return {
    crate: "ledger-accounts",
    dir: "crates/accounts",
    libRs,
    files: { "core.rs": STUB, ...files },
  };
}

function infraCase(files: Record<string, string> = {}, libRs?: string): CrateCase {
  return {
    ...INFRA_CASE,
    libRs: libRs ?? INFRA_CASE.libRs,
    files: { ...INFRA_CASE.files, ...files },
  };
}

function transactionCase(files: Record<string, string> = {}, libRs?: string): CrateCase {
  return {
    ...TRANSACTION_CASE,
    libRs: libRs ?? TRANSACTION_CASE.libRs,
    files: { ...TRANSACTION_CASE.files, ...files },
  };
}

function protocolCase(files: Record<string, string> = {}): CrateCase {
  return { ...PROTOCOL_CASE, files: { ...PROTOCOL_CASE.files, ...files } };
}

interface CrateFixtureOverrides {
  rootManifest?: string;
  memberManifests?: Record<string, string>;
  infraLibRs?: string;
  infraErrorRs?: string;
  rootInfraProdDep?: string;
  rootPackageExtra?: string;
  rootFeaturesExtra?: string;
  rootManifestExtra?: string;
  rootBinFiles?: Record<string, string>;
  gateMounts?: string;
  testSh?: string;
  lintFixSh?: string;
  testExecTs?: string;
  workflow?: string;
  orphanCrate?: string;
  omitExtCrates?: boolean;
  extCrateManifests?: Record<string, string>;
  omitConvertCallers?: readonly string[];
  convertCallerContent?: Record<string, string>;
  moduleCases?: readonly CrateCase[];
}

const LINT_DENIES = [
  'unwrap_used = "deny"',
  'expect_used = "deny"',
  'panic = "deny"',
  'todo = "deny"',
  'unimplemented = "deny"',
  'unreachable = "deny"',
].join("\n");

function memberManifest(name: string): string {
  return [
    "[package]",
    `name = "${name}"`,
    'version = "0.6.0"',
    'edition = "2024"',
    "",
    "[dev-dependencies]",
    name === "ledger-sync-engine"
      ? 'ledger-integration-test-support = { path = "../integration-test-support" }'
      : 'ledger-test-support = { path = "../test-support" }',
    "",
    "[lints]",
    "workspace = true",
    "",
  ].join("\n");
}

const INFRA_MANIFEST = [
  "[package]",
  'name = "ledger-infra"',
  'version = "0.6.0"',
  'edition = "2024"',
  "",
  "[features]",
  "test-utils = []",
  'http = ["dep:axum"]',
  "",
  "[dependencies]",
  'axum = { version = "0.8", optional = true }',
  "",
  "[lints]",
  "workspace = true",
  "",
].join("\n");

function writeCrateFile(backendDir: string, dir: string, rel: string, content: string): void {
  const abs = join(backendDir, dir, "src", rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content);
}

function makeCrateFixture(overrides: CrateFixtureOverrides = {}): string[] {
  const root = mkdtempSync(join(tmpdir(), "check-structure-crate-"));
  tempDirs.push(root);
  const backendDir = join(root, "backend");
  mkdirSync(backendDir, { recursive: true });

  const rootManifest =
    overrides.rootManifest ??
    [
      "[package]",
      'name = "tauri-app"',
      'version = "0.6.0"',
      'edition = "2024"',
      overrides.rootPackageExtra ?? "",
      "",
      "[features]",
      'test-utils = ["ledger-infra/test-utils"]',
      overrides.rootFeaturesExtra ?? "",
      "",
      "[dependencies]",
      overrides.rootInfraProdDep ?? 'ledger-infra = { path = "crates/infra" }',
      "",
      "[workspace]",
      'members = ["crates/*"]',
      'resolver = "3"',
      "",
      "[workspace.lints.clippy]",
      LINT_DENIES,
      "",
      "[dev-dependencies]",
      'tauri-app = { path = ".", features = ["test-utils"] }',
      "",
      "[lints]",
      "workspace = true",
      overrides.rootManifestExtra ?? "",
      "",
    ].join("\n");
  writeFileSync(join(backendDir, "Cargo.toml"), rootManifest);

  const cases = new Map<string, CrateCase>();
  for (const c of SKELETON_CASES) cases.set(c.dir, c);
  for (const c of overrides.moduleCases ?? []) {
    const member = CRATES.find((crate) => crate.dir === c.dir);
    if (member === undefined || member.name !== c.crate) {
      throw new Error(`夹具声明与 CRATES 政策核不一致：${c.crate} / ${c.dir}`);
    }
    cases.set(c.dir, c);
  }
  const omitCallers = new Set(overrides.omitConvertCallers ?? []);
  const callerContent = (file: string): string =>
    overrides.convertCallerContent?.[file] ?? CONVERT_CALL_STUB;
  for (const entry of CONVERT_CURRENT_CALLERS) {
    if (omitCallers.has(entry.file) || !entry.file.startsWith("crates/")) continue;
    const rest = entry.file.slice("crates/".length);
    const slash = rest.indexOf("/");
    const crateDir = `crates/${rest.slice(0, slash)}`;
    const fileName = rest.slice(slash + 1).replace(/^src\//, "");
    const key = fileName.replace(/\.rs$/, "");
    let spec = cases.get(crateDir);
    if (spec === undefined) {
      const crate = CRATES.find((c) => c.dir === crateDir);
      if (crate === undefined) continue;
      spec = defaultCase(crate.name, crateDir);
    }
    spec = { ...spec, files: { ...spec.files } };
    cases.set(crateDir, spec);
    const content = callerContent(entry.file);
    if (key === "lib") {
      spec.libRs += content;
    } else {
      spec.files[fileName] ??= content;
      if (!spec.libRs.includes(`mod ${key};`)) spec.libRs += `pub mod ${key};\n`;
    }
  }
  for (const crate of CRATES) {
    if (crate.dir === ".") continue;
    const c = cases.get(crate.dir) ?? defaultCase(crate.name, crate.dir);
    mkdirSync(join(backendDir, crate.dir, "src"), { recursive: true });
    const manifest =
      overrides.memberManifests?.[crate.dir] ??
      (crate.name === "ledger-infra" ? INFRA_MANIFEST : memberManifest(crate.name));
    writeFileSync(join(backendDir, crate.dir, "Cargo.toml"), manifest);
    writeFileSync(join(backendDir, crate.dir, "src", "lib.rs"), c.libRs);
    for (const [rel, content] of Object.entries(c.files)) {
      writeCrateFile(backendDir, crate.dir, rel, content);
    }
  }

  if (overrides.infraLibRs !== undefined) {
    writeFileSync(join(backendDir, INFRA_SRC_REL, "lib.rs"), overrides.infraLibRs);
  }
  if (overrides.infraErrorRs !== undefined) {
    writeFileSync(join(backendDir, INFRA_SRC_REL, "error.rs"), overrides.infraErrorRs);
  }

  mkdirSync(join(backendDir, "src", "test_support"), { recursive: true });
  writeFileSync(join(backendDir, "src", "lib.rs"), "pub fn stub() {}\n");
  writeFileSync(join(backendDir, "src", "test_support", "mod.rs"), STUB);
  for (const [rel, content] of Object.entries(overrides.rootBinFiles ?? {})) {
    const abs = join(backendDir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content);
  }

  for (const entry of CONVERT_CURRENT_CALLERS) {
    if (omitCallers.has(entry.file) || !entry.file.startsWith("src/")) continue;
    const abs = join(backendDir, entry.file);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, callerContent(entry.file));
  }

  if (overrides.orphanCrate !== undefined) {
    mkdirSync(join(backendDir, "crates", overrides.orphanCrate, "src"), { recursive: true });
    writeFileSync(
      join(backendDir, "crates", overrides.orphanCrate, "Cargo.toml"),
      '[package]\nname = "orphan"\nversion = "0.1.0"\nedition = "2024"\n',
    );
    writeFileSync(
      join(backendDir, "crates", overrides.orphanCrate, "src", "lib.rs"),
      "pub fn stub() {}\n",
    );
  }

  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  writeFileSync(
    join(root, "scripts", "gate-mounts.ts"),
    overrides.gateMounts ??
      "export const COMMANDS = [\n" +
        '  { command: ["cargo", "clippy", "--workspace", "--all-targets"] },\n' +
        '  { command: ["cargo", "fmt", "--all", "--", "--check"] },\n' +
        "];\n",
  );
  writeFileSync(
    join(root, "scripts", "test.sh"),
    overrides.testSh ?? "( cd backend && cargo test --workspace )\n",
  );
  writeFileSync(
    join(root, "scripts", "lint-fix.sh"),
    overrides.lintFixSh ??
      "( cd backend && cargo fmt --all && cargo clippy --fix --workspace --all-targets --all-features --allow-dirty --allow-staged )\n",
  );
  writeFileSync(
    join(root, "scripts", "test-exec.ts"),
    overrides.testExecTs ??
      "// 构建一次（口径说明：`cargo test` 默认执行面）\n" +
        'const BUILD = "cargo test --workspace --no-run"\n' +
        'runChild(cargo, ["test", "--workspace", "--no-run"], { cwd: BUILD })\n',
  );
  writeFileSync(
    join(root, ".github", "workflows", "build.yml"),
    overrides.workflow ??
      [
        "jobs:",
        "  b:",
        "    steps:",
        '      - run: cargo test --workspace --lib --test "*"',
        "      - run: cargo fmt --all --check",
        "      - run: cargo clippy --workspace --all-targets --all-features -- -D warnings",
        "",
      ].join("\n"),
  );

  if (overrides.omitExtCrates !== true) {
    for (const crate of EXT_CRATES) {
      const dir = join(root, crate.dir);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "Cargo.toml"),
        overrides.extCrateManifests?.[crate.dir] ??
          `[package]\nname = "${crate.name}"\nversion = "0.1.0"\nedition = "2024"\n\n[workspace]\n\n[dependencies]\nledger-app-core = { path = "../../backend/crates/app-core" }\n`,
      );
    }
  }

  return [join(backendDir, "src"), backendDir];
}

function fixtureWith(caseSpec: CrateCase, overrides: CrateFixtureOverrides = {}): string[] {
  return makeCrateFixture({
    ...overrides,
    moduleCases: [caseSpec, ...(overrides.moduleCases ?? [])],
  });
}

describe("check-structure（结构守门）", () => {
  it("真实仓库默认通过：模块面由 lib.rs 声明投影 + 白名单对壳层零依赖（T2-3 判据①）", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("零依赖");
    expect(r.output).toContain(`白名单 ${WHITELIST.length} 项`);
    expect(r.output).toContain(`crate 模块面 ${CRATE_MODULE_TARGETS.length} 份`);
    const domainCount = WHITELIST.filter((w) => w.layer === LAYER.DOMAIN).length;
    expect(r.output).toContain(`域目录 ${domainCount}`);
    const memberCrates = CRATES.filter(
      (crate) => crate.dir !== "." && crate.layer !== CRATE_LAYER.SHELL,
    );
    expect(CRATE_MODULE_TARGETS.length).toBe(memberCrates.length);
    expect([...CRATE_MODULE_TARGETS].map((t) => t.srcRel).sort()).toEqual(
      memberCrates.map((crate) => `${crate.dir}/src`).sort(),
    );
  });

  it("夹具骨架全部为干净桩时通过", () => {
    const r = run(makeCrateFixture());
    expect(r.status).toBe(0);
    expect(r.output).toContain("零依赖");
  });

  it("白名单已随 backend/src 退役而归空（#2711）", () => {
    expect(WHITELIST).toEqual([]);
  });
});

describe("check-structure 模块面投影核对（#1595：expected 由 lib.rs mod 声明派生）", () => {
  it("孤儿模块文件（磁盘多出未声明模块）→ 红（判据②：删检测即变红）", () => {
    const args = fixtureWith(accountsCase());
    writeCrateFile(args[1], "crates/accounts", "orphan.rs", STUB);
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未声明模块");
    expect(r.output).toContain("orphan");
    expect(r.output).toContain("crates/accounts/src");
  });

  it("孤儿模块目录（扫得到非测试文件的目录）→ 红", () => {
    const args = fixtureWith(accountsCase());
    writeCrateFile(args[1], "crates/accounts", "orphan_dir/helper.rs", STUB);
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未声明模块");
    expect(r.output).toContain("orphan_dir");
  });

  it("测试豁免形态不触发未声明：顶层 tests.rs 与仅含 tests.rs 的目录（ADR-0112）", () => {
    const args = fixtureWith(accountsCase());
    writeCrateFile(args[1], "crates/accounts", "tests.rs", STUB);
    writeCrateFile(args[1], "crates/accounts", "extra/tests.rs", STUB);
    expect(run(args).status).toBe(0);
  });

  it("lib.rs 声明而磁盘缺失 → 红（声明即 rustc 契约）", () => {
    const args = fixtureWith(accountsCase({}, "pub mod core;\npub mod ghost;\n"));
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("声明缺失");
    expect(r.output).toContain("ghost");
  });

  it("crate 根 lib.rs 缺失 → fail loud（无法派生 expected）", () => {
    const args = fixtureWith(accountsCase());
    rmSync(join(args[1], "crates/accounts/src/lib.rs"));
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("找不到 crate 根声明文件");
    expect(r.output).toContain("crates/accounts/src/lib.rs");
  });

  it("crate 根 lib.rs 是声明与再导出面：再导出不入 expected、不误报", () => {
    const args = fixtureWith(accountsCase({}, "pub mod core;\npub use crate::core::Account;\n"));
    expect(run(args).status).toBe(0);
  });

  it("文件模块与目录模块同名共存（transport.rs + transport/）→ 绿（声明面与磁盘双向全等）", () => {
    const args = fixtureWith({
      crate: "ledger-sync-engine",
      dir: "crates/sync-engine",
      libRs: "pub mod transport;\n",
      files: { "transport.rs": STUB, "transport/s3.rs": STUB },
    });
    expect(run(args).status).toBe(0);
  });

  it("形状判定：#[cfg(test)] mod tests; 豁免（ADR-0112）→ 绿", () => {
    const args = fixtureWith(accountsCase({}, "pub mod core;\n#[cfg(test)]\nmod tests;\n"));
    expect(run(args).status).toBe(0);
  });

  it("形状判定：豁免按目标模块名 tests 判，#[cfg(test)] mod helper; 仍需文件", () => {
    const bad = run(fixtureWith(accountsCase({}, "pub mod core;\n#[cfg(test)]\nmod helper;\n")));
    expect(bad.status).toBe(1);
    expect(bad.output).toContain("声明缺失");
    expect(bad.output).toContain("helper");
    const good = run(
      fixtureWith(
        accountsCase({ "helper.rs": STUB }, "pub mod core;\n#[cfg(test)]\nmod helper;\n"),
      ),
    );
    expect(good.status).toBe(0);
  });

  it("形状判定：非 pub mod、pub(crate) mod、#[allow(dead_code)] mod 计入 expected → 绿", () => {
    const args = fixtureWith(
      accountsCase(
        { "balance.rs": STUB, "command.rs": STUB, "core.rs": STUB, "model.rs": STUB },
        "mod balance;\n#[allow(dead_code)]\nmod command;\n#[allow(dead_code)] mod core;\npub(crate) mod model;\n",
      ),
    );
    expect(run(args).status).toBe(0);
  });

  it("形状判定：feature 门控 mod（含 rustfmt 拆行多行 cfg）计入 expected → 绿", () => {
    const args = fixtureWith(
      accountsCase(
        { "balance.rs": STUB, "command.rs": STUB, "core.rs": STUB, "model.rs": STUB },
        '#[cfg(feature = "x")]\nmod balance;\n' +
          '#[cfg(any(\n    test,\n    feature = "test-utils",\n))]\n#[doc(hidden)]\nmod command;\n' +
          "mod core;\nmod model;\n",
      ),
    );
    expect(run(args).status).toBe(0);
  });

  it("形状判定：raw identifier 声明（mod r#type;）计入 expected → 绿", () => {
    const args = fixtureWith(
      accountsCase({ "core.rs": STUB, "type.rs": STUB }, "pub mod core;\npub mod r#type;\n"),
    );
    expect(run(args).status).toBe(0);
  });

  it("形状判定：注释与字符串中的 mod 不误报（掩码边界）→ 绿", () => {
    const args = fixtureWith(
      accountsCase({}, '// mod phantom;\nconst DOC: &str = "mod phantom;";\npub mod core;\n'),
    );
    expect(run(args).status).toBe(0);
  });

  it("形状判定：#[path] mod → fail loud（改写模块↔文件映射）", () => {
    const args = fixtureWith(accountsCase({}, '#[path = "core_impl.rs"]\nmod core;\n'));
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("认不出的 lib.rs 声明形状");
    expect(r.output).toContain("path");
  });

  it("形状判定：include! → fail loud（展开面文本不可达）", () => {
    const args = fixtureWith(accountsCase({}, 'include!("generated.rs");\npub mod core;\n'));
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("认不出的 lib.rs 声明形状");
    expect(r.output).toContain("include!");
  });

  it("形状判定：内联模块块与认不出的属性链 → fail loud", () => {
    const inline = run(fixtureWith(accountsCase({}, "mod core { }\n")));
    expect(inline.status).toBe(1);
    expect(inline.output).toContain("内联模块块");
    const unknown = run(fixtureWith(accountsCase({}, "#[some_proc_macro]\nmod core;\n")));
    expect(unknown.status).toBe(1);
    expect(unknown.output).toContain("认不出的 lib.rs 声明形状");
    expect(unknown.output).toContain("some_proc_macro");
  });

  it("单文件模块声明但目录只剩测试豁免 → 红（声明面要真实模块，不静默失靶）", () => {
    const args = fixtureWith(accountsCase({}, "pub mod core;\npub mod only_tests;\n"));
    writeCrateFile(args[1], "crates/accounts", "only_tests/tests.rs", STUB);
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("声明缺失");
    expect(r.output).toContain("only_tests");
  });
});

describe("check-structure 跨 crate 依赖方向（#1596 cargo 退役 / ADR-0112）", () => {
  const crateManifest = (name: string, deps: string): string =>
    `[package]\nname = "${name}"\nversion = "0.6.0"\nedition = "2024"\n\n` +
    `[dependencies]\n${deps}\n\n[lints]\nworkspace = true\n`;

  const infraFixtureManifest = (devDeps: string): string =>
    '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
    '[features]\nhttp = ["dep:axum"]\n\n' +
    '[dependencies]\naxum = { version = "0.8", optional = true }\n\n' +
    `[dev-dependencies]\n${devDeps}\n\n[lints]\nworkspace = true\n`;

  it("基础设施文件引用域模块 / 域 crate 模块引用壳层 → 文本扫描已退役（红源换为编译期）", () => {
    expect(
      run(
        fixtureWith(
          infraCase({ "db/helper.rs": "use crate::test_support::open;\npub fn x() {}\n" }),
        ),
      ).status,
    ).toBe(0);
    const account = fixtureWith(accountsCase({ "core.rs": shellUse }));
    expect(run(account).status).toBe(0);
  });

  it("域 crate 声明 tauri 依赖 → 红（#2667：tauri 只许住 ledger-tauri-adapter）", () => {
    const r = run(
      fixtureWith(accountsCase(), {
        memberManifests: {
          "crates/accounts": crateManifest(
            "ledger-accounts",
            'tauri = { version = "2", features = ["tracing"] }',
          ),
        },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("tauri");
    expect(r.output).toContain("Tauri 已全量退役");
  });

  it("域 crate dev-dependencies 声明 tauri 依赖 → 红（测试面同样清零）", () => {
    const manifest =
      '[package]\nname = "ledger-accounts"\nversion = "0.6.0"\nedition = "2024"\n\n' +
      '[dev-dependencies]\ntauri = { version = "2", features = ["test"] }\n\n[lints]\nworkspace = true\n';
    const r = run(
      fixtureWith(accountsCase(), { memberManifests: { "crates/accounts": manifest } }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("Tauri 已全量退役");
  });

  it("任意成员 crate 声明 tauri 依赖 → 红（已全量退役）", () => {
    expect(CRATES.find((c) => c.name === "ledger-tauri-adapter")).toBeUndefined();
    const manifest =
      '[package]\nname = "ledger-app-core"\nversion = "0.6.0"\nedition = "2024"\n\n' +
      '[dependencies]\ntauri = { version = "2" }\n\n[lints]\nworkspace = true\n';
    const r = run(
      fixtureWith(accountsCase(), { memberManifests: { "crates/app-core": manifest } }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("tauri");
  });

  it("域 crate dev-dependencies 回加 tauri-app → 红（#2669：测试夹具只许 ledger-test-support）", () => {
    const manifest =
      '[package]\nname = "ledger-accounts"\nversion = "0.6.0"\nedition = "2024"\n\n' +
      '[dev-dependencies]\ntauri-app = { path = "../.." }\n\n[lints]\nworkspace = true\n';
    const r = run(
      fixtureWith(accountsCase(), { memberManifests: { "crates/accounts": manifest } }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("ledger-test-support");
  });

  it("ledger-sync-engine dev-dependencies 回加 tauri-app → 红（#2710：例外已清零）", () => {
    const manifest =
      '[package]\nname = "ledger-sync-engine"\nversion = "0.6.0"\nedition = "2024"\n\n' +
      '[dev-dependencies]\ntauri-app = { path = "../.." }\n\n[lints]\nworkspace = true\n';
    const r = run(
      fixtureWith(accountsCase(), { memberManifests: { "crates/sync-engine": manifest } }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("tauri-app");
  });

  it("成员 crate 在 [dependencies] 声明 ledger-integration-test-support → 红（#2710：仅供测试编译）", () => {
    const manifest =
      '[package]\nname = "ledger-accounts"\nversion = "0.6.0"\nedition = "2024"\n\n' +
      '[dependencies]\nledger-integration-test-support = { path = "../integration-test-support" }\n\n' +
      "[lints]\nworkspace = true\n";
    const r = run(
      fixtureWith(accountsCase(), { memberManifests: { "crates/accounts": manifest } }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("ledger-integration-test-support");
  });

  it("成员 crate 在 [dependencies] 声明 ledger-test-support → 红（#2665 B1）", () => {
    const manifest =
      '[package]\nname = "ledger-accounts"\nversion = "0.6.0"\nedition = "2024"\n\n' +
      '[dependencies]\nledger-test-support = { path = "../test-support" }\n\n' +
      "[lints]\nworkspace = true\n";
    const r = run(
      fixtureWith(accountsCase(), { memberManifests: { "crates/accounts": manifest } }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("ledger-test-support");
  });

  it("根包 optional + dep: 门控声明 ledger-test-support → 绿（生产图零命中，集成测试可达）", () => {
    const args = fixtureWith(accountsCase(), {
      rootManifest: [
        "[package]",
        'name = "tauri-app"',
        'version = "0.6.0"',
        'edition = "2024"',
        "",
        "[features]",
        'test-utils = ["dep:ledger-test-support", "ledger-infra/test-utils"]',
        "",
        "[dependencies]",
        'ledger-infra = { path = "crates/infra" }',
        'ledger-test-support = { path = "crates/test-support", optional = true }',
        "",
        "[workspace]",
        'members = ["crates/*"]',
        'resolver = "3"',
        "",
        "[workspace.lints.clippy]",
        LINT_DENIES,
        "",
        "[dev-dependencies]",
        'tauri-app = { path = ".", features = ["test-utils"] }',
        "",
        "[lints]",
        "workspace = true",
        "",
      ].join("\n"),
    });
    expect(run(args).status).toBe(0);
  });

  it("成员 crate 在 [dependencies] 声明 ledger-test-support → 红（#2669：仅供测试编译）", () => {
    const r = run(
      fixtureWith(accountsCase(), {
        memberManifests: {
          "crates/accounts": crateManifest(
            "ledger-accounts",
            'ledger-test-support = { path = "../test-support" }',
          ),
        },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("[dev-dependencies]");
  });

  it("协议 crate 模块引用域目录 → 文本扫描已退役（红源换为编译期 / 层秩声明面）", () => {
    const args = fixtureWith(
      protocolCase({ "op.rs": "use crate::test_support::open;\npub fn x() {}\n" }),
    );
    expect(run(args).status).toBe(0);
  });

  it("域 crate 模块引用同步域 → 文本扫描已退役（红源换为编译期 / 声明面禁令）", () => {
    const args = fixtureWith(
      accountsCase({ "core.rs": "use crate::sync_engine::engine::ReplayEffect;\npub fn x() {}\n" }),
    );
    expect(run(args).status).toBe(0);
  });

  it("基础设施 dev-dependency 反向依赖更高层 crate 未留痕 → 红（换载体：声明面核对）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra": infraFixtureManifest('ledger-policy = { path = "../policy" }'),
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("基础设施→域方向");
    expect(r.output).toContain("ledger-policy");
  });

  it("基础设施 dev-dependency 已留痕于台账（测试专用边）→ 绿", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra": infraFixtureManifest(
          'ledger-test-support = { path = "../test-support" }\nledger-transaction = { path = "../transaction" }',
        ),
      },
    });
    expect(run(args).status).toBe(0);
  });

  it("基础设施 dev-dependency 指向非域层（协议 / 基础设施）→ 不受台账约束（生产方向仍归层秩核对）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra": infraFixtureManifest(
          'ledger-infra = { path = "." }\nledger-sync-protocol = { path = "../sync-protocol" }',
        ),
      },
    });
    expect(run(args).status).toBe(0);
  });

  it("基础设施 crate 生产依赖域 crate → 红（层秩声明面核对，F8 生产面换载体后仍守）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra":
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[features]\nhttp = ["dep:axum"]\n\n' +
          '[dependencies]\naxum = { version = "0.8", optional = true }\n' +
          'ledger-policy = { path = "../policy" }\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crate 依赖方向");
    expect(r.output).toContain("ledger-infra");
    expect(r.output).toContain("ledger-policy");
  });

  it("协议 crate 生产依赖域 crate / 壳 crate → 红（层秩声明面核对，#1089 退役文本扫描后仍守）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/sync-protocol": crateManifest(
          "ledger-sync-protocol",
          'ledger-transaction = { path = "../transaction" }\nledger-app-core = { path = "../app-core" }',
        ),
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crate 依赖方向");
    expect(r.output).toContain("ledger-sync-protocol");
    expect(r.output).toContain("ledger-transaction");
    expect(r.output).toContain("ledger-app-core");
  });

  it("账户域 crate 生产依赖核心交易域 crate → 绿（域→域合法上层依赖，ADR-0112）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/accounts": crateManifest(
          "ledger-accounts",
          'ledger-transaction = { path = "../transaction" }',
        ),
      },
    });
    expect(run(args).status).toBe(0);
  });

  it("真实仓库默认通过：跨 crate 方向走声明面（认许边留痕于脚本）", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("跨 crate 依赖方向：声明面判定");
    expect(r.output).toContain("基础设施 dev-dependency 方向零未留痕声明（认许边 5 条");
  });
});

describe("check-structure 基础设施 crate 内块间禁边（ADR-0112 / #1134）", () => {
  it("db 引用 boot（非认许边文件）→ 红并定位文件行号", () => {
    const args = fixtureWith(
      infraCase({
        "db/helper.rs": "use crate::boot::encryption::probe_file_kind;\npub fn x() {}\n",
      }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crate 内反向依赖");
    expect(r.output).toContain("db/helper.rs:1");
  });

  it("块间禁边两形态都入扫描：db.rs（单文件模块）注入违规同样红", () => {
    const args = fixtureWith({
      crate: "ledger-infra",
      dir: "crates/infra",
      libRs: INFRA_CASE.libRs,
      files: {
        "boot/mod.rs": STUB,
        "db.rs": "use crate::boot::encryption::probe_file_kind;\npub fn x() {}\n",
        "error.rs": INFRA_CASE.files["error.rs"] as string,
        "test_utils.rs": STUB,
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crate 内反向依赖");
    expect(r.output).toContain("db.rs:1");
  });

  it("db 引用 signals → 红（shell_support 靶已随 #1108 迁出退役）", () => {
    const args = fixtureWith(
      infraCase({ "db/runtime.rs": "use crate::signals::WriteOp;\npub fn x() {}\n" }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("signals");
  });

  it("db/mod.rs 再导出 shim 合规绿；他文件同引用红", () => {
    const shim = "pub use crate::boot::{encryption, data_location};\npub fn x() {}\n";
    expect(run(fixtureWith(infraCase({ "db/mod.rs": shim }))).status).toBe(0);
    const bad = fixtureWith(infraCase({ "db/helper.rs": shim }));
    const r = run(bad);
    expect(r.status).toBe(1);
    expect(r.output).toContain("db/helper.rs:1");
  });

  it("boot → db 合法单向 → 绿", () => {
    const args = fixtureWith(
      infraCase({ "boot/helper.rs": "use crate::db::open_connection;\npub fn x() {}\n" }),
    );
    expect(run(args).status).toBe(0);
  });

  it("注释与字符串中的块路径不误报", () => {
    const args = fixtureWith(
      infraCase({
        "db/helper.rs": [
          "/// [`crate::boot`] 升顶层（文档注释不算）",
          "// 历史 shell_support 引用已随 #1108 迁出根包",
          'let s = "crate::signals::WriteOp";',
          "pub fn f() {}",
          "",
        ].join("\n"),
      }),
    );
    expect(run(args).status).toBe(0);
  });

  it("外挂测试豁免：db/tests/ 引用 boot 不红", () => {
    const args = fixtureWith(
      infraCase({
        "db/tests/common.rs": "pub fn s() { crate::boot::encryption::probe_file_kind(); }\n",
      }),
    );
    expect(run(args).status).toBe(0);
  });
});

describe("check-structure 模型域化禁令（ADR-0112 / #424 T7 收口）", () => {
  it("规则①：crate::models 全局模型路径残留 → 红", () => {
    const args = fixtureWith(
      accountsCase({ "core.rs": "use crate::models::Transaction;\npub fn x() {}\n" }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("全局模型路径残留");
    expect(r.output).toContain("core.rs:1");
  });

  it("规则①：tauri_app_lib::models 形态同样识别 → 红（根 src 全树扫描）", () => {
    const args = makeCrateFixture();
    writeCrateFile(
      args[1],
      ".",
      "commands/transactions.rs",
      "let t: tauri_app_lib::models::Transaction;\n",
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("全局模型路径残留");
  });

  it("规则①：注释与字符串中的 models 路径不误报（掩码边界）", () => {
    const args = makeCrateFixture();
    writeCrateFile(
      args[1],
      "src",
      "test_support/cost.rs",
      [
        "/// 全局模型目录已消亡，crate::models 是历史形态（文档注释不算引用）",
        "// 见 crate::models::Transaction 说明",
        'let s = "crate::models::Transaction";',
        "pub fn f() {}",
      ].join("\n"),
    );
    expect(run(args).status).toBe(0);
  });

  it("规则①：外挂测试豁免（tests.rs / tests/ 目录不参与扫描）", () => {
    const args = makeCrateFixture();
    writeCrateFile(args[1], ".", "test_support/tests.rs", "use crate::models::Transaction;\n");
    writeCrateFile(
      args[1],
      ".",
      "test_support/tests/scaffold.rs",
      "use tauri_app_lib::models::Transaction;\n",
    );
    expect(run(args).status).toBe(0);
  });

  it("规则②：域接缝 glob 再导出 pub use model::* → 红", () => {
    const args = makeCrateFixture();
    writeCrateFile(args[1], ".", "test_support/mod.rs", "mod model;\npub use model::*;\n");
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("glob 再导出");
    expect(r.output).toContain("test_support/mod.rs:2");
  });

  it("规则②：跨域拍平与旧全局目录同名形态 → 红", () => {
    const flat = makeCrateFixture();
    writeCrateFile(flat[1], ".", "test_support/mod.rs", "pub use crate::transaction::model::*;\n");
    expect(run(flat).output).toContain("glob 再导出");
    const legacy = makeCrateFixture();
    writeCrateFile(legacy[1], ".", "test_support/mod.rs", "pub use models::*;\n");
    expect(run(legacy).output).toContain("glob 再导出");
  });

  it("规则②：pub(crate) use、大括号 glob 与跨行 pub use 同样拦截", () => {
    const cases: Array<[string, string]> = [
      ["pub(crate) glob", "pub(crate) use model::*;\n"],
      ["大括号 glob", "pub use model::{*};\n"],
      ["跨行 pub use", "pub use\n  crate::transaction::model::*;\n"],
      ["大括号全局 models", "use crate::{models};\n"],
    ];
    for (const [label, src] of cases) {
      const args = fixtureWith(accountsCase({ "core.rs": src }));
      const r = run(args);
      expect(r.status, `${label} 应拦截`).toBe(1);
    }
  });

  it("规则②：域模型文件内 glob 聚合 → 红（文件与目录形态同判）", () => {
    const fileCase = makeCrateFixture();
    writeCrateFile(fileCase[1], ".", "test_support/model.rs", "pub use super::crud::*;\n");
    const r = run(fileCase);
    expect(r.status).toBe(1);
    expect(r.output).toContain("glob 聚合");
    expect(r.output).toContain("test_support/model.rs:1");
    const dirCase = makeCrateFixture();
    writeCrateFile(
      dirCase[1],
      ".",
      "test_support/model/price.rs",
      "pub use crate::test_support::types::*;\npub fn x() {}\n",
    );
    const r2 = run(dirCase);
    expect(r2.status).toBe(1);
    expect(r2.output).toContain("域模型文件内 glob 聚合");
    expect(r2.output).toContain("test_support/model/price.rs");
  });

  it("规则②：逐类型再导出与域内私有 glob 引用合规 → 绿", () => {
    const args = makeCrateFixture();
    writeCrateFile(
      args[1],
      ".",
      "test_support/mod.rs",
      "mod model;\npub use model::{Item, ItemInput};\n",
    );
    writeCrateFile(
      args[1],
      ".",
      "test_support/behavior.rs",
      "use super::model::*;\npub fn x() {}\n",
    );
    writeCrateFile(args[1], ".", "test_support/model.rs", "pub struct Item;\n");
    expect(run(args).status).toBe(0);
  });
});

describe("check-structure 原生事务语句禁令（issue #1014 / #1003 定案 7）", () => {
  it("产品代码手写 BEGIN → 红并定位文件行号", () => {
    const args = fixtureWith(
      accountsCase({
        "core.rs": 'pub fn f(conn: &Connection) {\n    conn.execute("BEGIN", []);\n}\n',
      }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("原生事务语句");
    expect(r.output).toContain("core.rs:2");
    expect(r.output).toContain("db/tx_scope.rs");
  });

  it("COMMIT / ROLLBACK 手写与 execute_batch 变体同样识别 → 红", () => {
    const args = fixtureWith(
      accountsCase({
        "core.rs":
          'pub fn f(conn: &Connection) {\n    conn.execute("COMMIT", []);\n    conn.execute_batch("ROLLBACK");\n}\n',
      }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("core.rs:2");
    expect(r.output).toContain("core.rs:3");
    expect(r.output).toContain("db/tx_scope.rs");
  });

  it("多行 execute_batch、原始字符串、前导空白与小写事务语句同样识别 → 红", () => {
    const cases: Array<[string, string]> = [
      [
        "跨行 execute_batch",
        'pub fn f(conn: &Connection) {\n    conn.execute_batch(\n        "BEGIN IMMEDIATE;",\n    );\n}\n',
      ],
      ["原始字符串", 'pub fn f(conn: &Connection) {\n    conn.execute(r#"BEGIN"#, []);\n}\n'],
      ["小写关键字", 'pub fn f(conn: &Connection) {\n    conn.execute("commit", []);\n}\n'],
      ["前导空白", 'pub fn f(conn: &Connection) {\n    conn.execute_batch("  ROLLBACK;");\n}\n'],
    ];
    for (const [label, src] of cases) {
      const args = fixtureWith(accountsCase({ "core.rs": src }));
      const r = run(args);
      expect(r.status, `${label} 应拦截`).toBe(1);
      expect(r.output).toContain("原生事务语句");
    }
  });

  it("唯一合法住址 db/tx_scope.rs 内的原生事务语句 → 绿（execute 与 execute_batch 同）", () => {
    const args = fixtureWith(
      infraCase({
        "db/tx_scope.rs":
          'pub fn hold(conn: &Connection) {\n    conn.execute("BEGIN", []);\n    conn.execute_batch("COMMIT");\n}\n',
      }),
    );
    expect(run(args).status).toBe(0);
  });

  it('注释中的 execute("BEGIN") 不误报（只掩码注释、保留字符串）', () => {
    const args = fixtureWith(
      accountsCase({
        "core.rs": [
          '// 原生事务语句禁令：conn.execute("BEGIN", []) 只许出现在 db/tx_scope.rs',
          '/// conn.execute("COMMIT", [])',
          "pub fn f() {}",
          "",
        ].join("\n"),
      }),
    );
    expect(run(args).status).toBe(0);
  });

  it("真实仓库默认通过：原生事务语句仅 db/tx_scope.rs 一处", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("原生事务语句全树扫描");
  });
});

describe("check-structure 交易域区级层序（ADR-0112 / #1181 / #1597）", () => {
  it("④ 根级单文件必须进区目录（fail loud）→ 红（#1597，删除检查即变红）", () => {
    const args = fixtureWith(
      transactionCase({ "search_semantics.rs": STUB }, TRANSACTION_CASE.libRs),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("根级单文件必须进区目录");
  });

  it("④ 未登记区归属的顶层目录 → 红（判向不静默失靶，#1597）", () => {
    const args = fixtureWith(
      transactionCase(
        { "rogue_zone/helper.rs": STUB },
        TRANSACTION_CASE.libRs + "pub mod rogue_zone;\n",
      ),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("区目录未登记区归属");
  });

  it("区目录表与真实仓库顶层区目录全等（#1597）：zone 表无悬空行、顶层目录全有区归属", () => {
    const srcDir = join(process.cwd(), "backend", "crates", "transaction", "src");
    const dirs = readdirSync(srcDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== "tests")
      .map((e) => e.name)
      .filter((name) => readdirSync(join(srcDir, name)).some((f) => f.endsWith(".rs")))
      .sort();
    expect(Object.keys(TRANSACTION_ZONE_BY_DIR).sort()).toEqual(dirs);
  });

  it("真实仓库默认通过：区级层序零未认许反向引用（#1182 消除反边后认许边归空）", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("区级层序零未认许反向引用");
    expect(r.output).toContain(`认许边 ${TRANSACTION_ZONE_ALLOWED_EDGES.length} 条`);
  });

  it("② 共享语义引用写路径（认许边之外）→ 红并定位文件行号", () => {
    const args = fixtureWith(
      transactionCase({
        "command/payload.rs": "use crate::write::writer::NormalizedRow;\npub fn x() {}\n",
      }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("区级反向依赖");
    expect(r.output).toContain("command/payload.rs:1");
  });

  it("② 共享语义引用接缝（认许边之外）→ 红", () => {
    const args = fixtureWith(
      transactionCase({
        "shared/search_text.rs": "use crate::seams::merchant::ensure_merchant;\npub fn x() {}\n",
      }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("区级反向依赖");
  });

  it("② 接缝引用路径区（写 / 读）→ 红", () => {
    const seamToWrite = fixtureWith(
      transactionCase({
        "seams/merchant.rs": "use crate::write::protocol::create;\npub fn x() {}\n",
      }),
    );
    expect(run(seamToWrite).status).toBe(1);
    const seamToRead = fixtureWith(
      transactionCase({
        "seams/investment.rs": "use crate::read::list_transactions;\npub fn x() {}\n",
      }),
    );
    expect(run(seamToRead).status).toBe(1);
  });

  it("② 写读两径互不依赖（双向）→ 红", () => {
    const writeToRead = fixtureWith(
      transactionCase({
        "write/batch.rs": "use crate::read::search::search_transactions;\npub fn x() {}\n",
      }),
    );
    const r = run(writeToRead);
    expect(r.status).toBe(1);
    expect(r.output).toContain("区级反向依赖");
    const readToWrite = fixtureWith(
      transactionCase({
        "read/extra.rs": "use crate::write::batch::TransactionBatch;\npub fn x() {}\n",
      }),
    );
    expect(run(readToWrite).status).toBe(1);
  });

  it("合法层序链：写→接缝→共享语义、读→同区、同区互依 → 绿", () => {
    const args = fixtureWith(
      transactionCase({
        "write/batch.rs":
          "use crate::seams::balance::recalculate;\nuse crate::amount::TransactionKind;\npub fn x() {}\n",
        "read/search.rs":
          "use crate::read::source::list_view;\nuse crate::model::Transaction;\npub fn y() {}\n",
        "write/protocol.rs": "use crate::write::writer::insert_row;\npub fn z() {}\n",
      }),
    );
    expect(run(args).status).toBe(0);
  });

  it("crate 根 lib.rs 是声明与再导出面：跨区再导出不参与区级判向（免登不误报）", () => {
    const args = fixtureWith(
      transactionCase(
        {},
        TRANSACTION_CASE.libRs + "pub use crate::write::writer::NormalizedRow;\n",
      ),
    );
    expect(run(args).status).toBe(0);
  });

  it("注释与字符串中的跨区路径不误报（掩码边界）", () => {
    const args = fixtureWith(
      transactionCase({
        "shared/search_text.rs": [
          "/// 消费方见 `crate::write::writer` 与 `crate::read`（文档注释不算依赖）",
          "// crate::write::protocol::create",
          'let s = "crate::write::batch::run";',
          "pub fn f() {}",
          "",
        ].join("\n"),
      }),
    );
    expect(run(args).status).toBe(0);
  });

  it("花括号列举逐条展开：非首段跨区条目同样命中", () => {
    const args = fixtureWith(
      transactionCase({
        "shared/search_text.rs":
          "use crate::{model::Transaction, read::list_view};\npub fn x() {}\n",
      }),
    );
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("区级反向依赖");
    expect(r.output).toContain("read");
  });

  it("花括号列举闭括号后文本不吞入：后续枚举变体同名不误报（off-by-one 回归锚）", () => {
    const args = fixtureWith(
      transactionCase({
        "shared/search_text.rs":
          "use crate::{model::Transaction};\npub enum E { A, write }\npub fn x() {}\n",
      }),
    );
    expect(run(args).status).toBe(0);
  });

  it("外挂测试豁免：write/writer/tests/ 引用读路径不红（ADR-0112）", () => {
    const args = fixtureWith(
      transactionCase({
        "write/writer/tests/fixture.rs": "use crate::read::list_view;\npub fn s() {}\n",
      }),
    );
    expect(run(args).status).toBe(0);
  });
});

describe("check-structure crate 边界核对（spec #1086 / issue #1087 门禁前置）", () => {
  it("workspace 骨架夹具：成员登记 + 门禁继承 + 命令覆盖齐全 → 通过", () => {
    const r = run(makeCrateFixture());
    expect(r.status).toBe(0);
    expect(r.output).toContain(`crate 边界 ${CRATES.length} 个`);
  });

  it("真实仓库默认通过：crate 边界核对入摘要", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.output).toContain(`crate 边界 ${CRATES.length} 个`);
  });

  it("EXT_CRATES 登记 ledger-native 为壳层外部 crate 且不入后端 CRATES（#2731）", () => {
    expect(EXT_CRATES).toEqual([
      {
        name: "ledger-native",
        dir: "ext/ledger-native",
        layer: CRATE_LAYER.SHELL,
      },
    ]);
    expect(CRATES.some((crate) => crate.name === "ledger-native")).toBe(false);
    const r = run(makeCrateFixture());
    expect(r.status).toBe(0);
    expect(r.output).toContain("EXT_CRATES 1 个");
  });

  it("EXT_CRATES 登记的外部 crate 目录缺失 → 红（删除登记目录即变红，#2731）", () => {
    const r = run(makeCrateFixture({ omitExtCrates: true }));
    expect(r.status).toBe(1);
    expect(r.output).toContain("EXT_CRATES");
    expect(r.output).toContain("ledger-native");
    expect(r.output).toContain("ext/ledger-native");
  });

  it("EXT_CRATES 清单包名与登记不一致 → 红（#2731）", () => {
    const r = run(
      makeCrateFixture({
        extCrateManifests: {
          "ext/ledger-native":
            '[package]\nname = "ledger-other"\nversion = "0.1.0"\nedition = "2024"\n',
        },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("EXT_CRATES");
    expect(r.output).toContain("ledger-other");
  });

  it("SHELL 外部 crate 的 path 依赖指向 backend/ 外 → 红（壳→核心方向，#2731）", () => {
    const r = run(
      makeCrateFixture({
        extCrateManifests: {
          "ext/ledger-native":
            '[package]\nname = "ledger-native"\nversion = "0.1.0"\nedition = "2024"\n\n[dependencies]\nledger-app-core = { path = "../elsewhere" }\n',
        },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("EXT_CRATES");
    expect(r.output).toContain("无指向 backend/");
  });

  it("SHELL 外部 crate 无 path 依赖 → 红（layer 须被生产校验消费，#2731）", () => {
    const r = run(
      makeCrateFixture({
        extCrateManifests: {
          "ext/ledger-native":
            '[package]\nname = "ledger-native"\nversion = "0.1.0"\nedition = "2024"\n\n[dependencies]\nserde = "1"\n',
        },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("EXT_CRATES");
    expect(r.output).toContain("无指向 backend/");
  });

  it("成员 crate 删掉 [lints] workspace = true → 红（门禁继承删除即变红）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        [INFRA_SRC_REL.slice(0, -"/src".length)]:
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("门禁继承");
    expect(r.output).toContain("ledger-infra");
  });

  it("根包删掉 [lints] workspace = true → 红", () => {
    const args = makeCrateFixture({
      rootManifest: [
        "[package]",
        'name = "tauri-app"',
        'version = "0.6.0"',
        'edition = "2024"',
        "",
        "[workspace]",
        'members = ["crates/*"]',
        'resolver = "3"',
        "",
        "[workspace.lints.clippy]",
        LINT_DENIES,
        "",
      ].join("\n"),
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("根包缺 [lints] workspace = true");
  });

  it("新增成员目录未登记 CRATES → 红（成员登记删除即变红）", () => {
    const args = makeCrateFixture({ orphanCrate: "newdomain" });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未登记 CRATES");
    expect(r.output).toContain("crates/newdomain");
  });

  it("workspace members 未用 crates/* glob → 红", () => {
    const args = makeCrateFixture({
      rootManifest: [
        "[package]",
        'name = "tauri-app"',
        'version = "0.6.0"',
        'edition = "2024"',
        "",
        "[workspace]",
        'members = ["crates/infra"]',
        'resolver = "3"',
        "",
        "[workspace.lints.clippy]",
        LINT_DENIES,
        "",
        "[lints]",
        "workspace = true",
        "",
      ].join("\n"),
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crates/*");
  });

  it("静态检查/测试命令缺 --workspace → 红（命令覆盖全成员删除即变红）", () => {
    const args = makeCrateFixture({ testSh: "( cd backend && cargo test )\n" });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("缺 --workspace");
    expect(r.output).toContain("test.sh");
  });

  it("test-exec.ts（.ts 形态宿主）缺 --workspace → 红（#1112 登记）", () => {
    const args = makeCrateFixture({ testExecTs: 'const BUILD = "cargo test --no-run"\n' });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("缺 --workspace");
    expect(r.output).toContain("test-exec.ts");
  });

  it("test-exec.ts 注释里的 `cargo test` 不算命令（.ts 注释掩码，不假红）", () => {
    const args = makeCrateFixture({
      testExecTs:
        "// 口径说明：`cargo test` 默认执行面\n" +
        "/** 另一处：cargo test --no-run */\n" +
        'const BUILD = "cargo test --workspace --no-run"\n',
    });
    expect(run(args).status).toBe(0);
  });

  it("test-exec.ts 数组形态命令（真实命令面）缺 --workspace → 红（#1112 P2 登记生效）", () => {
    const args = makeCrateFixture({
      testExecTs: "runChild(cargo, ['test', '--no-run'], { cwd: root })\n",
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("数组形态缺");
    expect(r.output).toContain("test-exec.ts");
  });

  it("test-exec.ts 数组形态命令带 --workspace → 通过（数组面单独成立）", () => {
    const args = makeCrateFixture({
      testExecTs: "runChild(cargo, ['test', '--workspace', '--no-run'], { cwd: root })\n",
    });
    expect(run(args).status).toBe(0);
  });

  it("命令被 echo 包成说明文字 → 红（引号内不是命令面，拒绝空集假绿，#1112 P1）", () => {
    const args = makeCrateFixture({
      testSh: 'echo "( cd backend && cargo test --workspace )"\n',
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未发现任何命令位置上的 cargo 命令");
    expect(r.output).toContain("空集假绿");
  });

  it("`--all-targets` 等 `--all*` 旗标不算 workspace 范围 → 红（防假绿回归）", () => {
    const args = makeCrateFixture({
      lintFixSh:
        "( cd backend && cargo clippy --fix --all-targets --all-features --allow-dirty --allow-staged )\n",
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("缺 --workspace");
    expect(r.output).toContain("lint-fix.sh");
  });

  it("cargo fmt 缺 --all → 红（fmt 的 workspace 别名是 --all）", () => {
    const args = makeCrateFixture({
      gateMounts: 'export const COMMANDS = [{ command: ["cargo", "fmt", "--", "--check"] }];\n',
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("缺 '--workspace'");
    expect(r.output).toContain("gate-mounts.ts");
  });

  it("基础设施 crate 反向依赖壳层 crate → 红（依赖方向核对）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra":
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[dependencies]\nledger-app-core = { path = "../app-core" }\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crate 依赖方向");
    expect(r.output).toContain("ledger-infra");
  });

  it("基础设施 crate 测试以 dev-dependency 反向依赖壳层 → 绿（测试专用边，spec #1086）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra":
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[features]\nhttp = ["dep:axum"]\n\n' +
          '[dependencies]\naxum = { version = "0.8", optional = true }\n\n' +
          '[dev-dependencies]\nledger-test-support = { path = "../test-support" }\n\n[lints]\nworkspace = true\n',
      },
    });
    expect(run(args).status).toBe(0);
  });

  it("域 crate 生产依赖壳层 crate → 红（依赖方向核对，编译期拒绝的机器面）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/accounts":
          '[package]\nname = "ledger-accounts"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[dependencies]\nledger-app-core = { path = "../app-core" }\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("crate 依赖方向");
    expect(r.output).toContain("ledger-accounts");
  });

  it("域 crate 生产依赖更底层域 crate → 绿（域→域合法上层依赖，ADR-0112 决策 2）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/accounts":
          '[package]\nname = "ledger-accounts"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[dependencies]\nledger-transaction = { path = "../transaction" }\n\n' +
          '[dev-dependencies]\nledger-test-support = { path = "../test-support" }\n\n[lints]\nworkspace = true\n',
      },
    });
    expect(run(args).status).toBe(0);
  });

  it("全成员 crate 生产依赖壳层 crate → 逐个红（旧逐 crate describe 的声明面覆盖等价）", () => {
    for (const crate of CRATES) {
      if (crate.dir === "." || crate.layer === CRATE_LAYER.SHELL) continue;
      const manifest =
        `[package]\nname = "${crate.name}"\nversion = "0.6.0"\nedition = "2024"\n\n` +
        '[dependencies]\nledger-app-core = { path = "../app-core" }\n\n[lints]\nworkspace = true\n';
      const args = makeCrateFixture({ memberManifests: { [crate.dir]: manifest } });
      const r = run(args);
      expect(r.status, `${crate.name} 生产依赖壳层未变红`).toBe(1);
      expect(r.output).toContain("crate 依赖方向");
      expect(r.output).toContain(crate.name);
    }
  });

  it("业务域 crate 生产依赖多端同步域 crate → 红（同层禁边，ADR-0101 决策 4b / #1107）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/accounts":
          '[package]\nname = "ledger-accounts"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[dependencies]\nledger-sync-engine = { path = "../sync-engine" }\n\n' +
          '[dev-dependencies]\nledger-test-support = { path = "../test-support" }\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain(
      "业务域 crate ledger-accounts 生产依赖多端同步域 ledger-sync-engine",
    );
  });
});

describe("check-structure test_utils 生产编译门（ADR-0112 / issue #1132）", () => {
  const infraLibRsWith = (testUtilsDecl: string): string =>
    "pub mod boot;\npub mod db;\npub mod error;\n" + testUtilsDecl;

  it("真实仓库与骨架夹具默认通过：cfg 门 + 生产依赖不启用 test-utils", () => {
    expect(run([]).output).toContain("test_utils 生产编译门");
    expect(run(makeCrateFixture()).status).toBe(0);
  });

  it("infra lib.rs 摘掉 test_utils cfg 门 → 红（删除 cfg 门即变红）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith("pub fn stub() {}\n#[doc(hidden)]\npub mod test_utils;\n"),
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("test_utils 生产编译门");
    expect(r.output).toContain("cfg 门");
  });

  it("模块声明前只有普通注释 → 仍红（注释不构成门）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith(
        "pub fn stub() {}\n// 仅注释说明，不构成门\npub mod test_utils;\n",
      ),
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("test_utils 生产编译门");
  });

  it("cfg 门写在 doc(hidden) 之前 → 绿（属性顺序不敏感）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith(
        'pub fn stub() {}\n#[doc(hidden)]\n#[cfg(any(test, feature = "test-utils"))]\npub mod test_utils;\n',
      ),
    });
    expect(run(args).status).toBe(0);
  });

  it("rustfmt 拆行的多行 cfg 门 → 绿（属性链解析读到配对闭合为止，#1469）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith(
        'pub fn stub() {}\n#[cfg(any(\n    test,\n    feature = "test-utils",\n))]\n#[doc(hidden)]\npub mod test_utils;\n',
      ),
    });
    expect(run(args).status).toBe(0);
  });

  it("多行 cfg 门内注释提及 not( 不误判 → 绿（属性全文掩码注释后判定，#1469）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith(
        'pub fn stub() {}\n#[cfg(any(\n    // 反向门 not(test) 形态已废弃，改为 feature 放行\n    feature = "test-utils",\n))]\npub mod test_utils;\n',
      ),
    });
    expect(run(args).status).toBe(0);
  });

  it("多行反向门 #[cfg(not(…))] → 仍红（多行解析不弱化反向门判定，#1469）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith(
        "pub fn stub() {}\n#[cfg(not(\n    test,\n))]\npub mod test_utils;\n",
      ),
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("test_utils 生产编译门");
    expect(r.output).toContain("放行测试");
  });

  it("反向门 #[cfg(not(test))] → 红（模块只留给生产）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith("pub fn stub() {}\n#[cfg(not(test))]\npub mod test_utils;\n"),
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("放行测试");
  });

  it("与测试无关的 cfg 门 → 红（等价于无门）", () => {
    const args = makeCrateFixture({
      infraLibRs: infraLibRsWith(
        "pub fn stub() {}\n#[cfg(debug_assertions)]\npub mod test_utils;\n",
      ),
    });
    expect(run(args).status).toBe(1);
  });

  it("根包生产依赖 ledger-infra 启用 test-utils → 红（生产会编入测试器具）", () => {
    const args = makeCrateFixture({
      rootInfraProdDep: 'ledger-infra = { path = "crates/infra", features = ["test-utils"] }',
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("test_utils 生产编译门");
    expect(r.output).toContain("生产依赖");
  });

  it("infra / 根包 [features] default 含 test-utils（含转发链） → 红", () => {
    const infraDefault = makeCrateFixture({
      memberManifests: {
        "crates/infra":
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[features]\ntest-utils = []\ndefault = ["test-utils"]\n\n[lints]\nworkspace = true\n',
      },
    });
    expect(run(infraDefault).output).toContain("default 包含 test-utils");
    const rootDefault = makeCrateFixture({ rootFeaturesExtra: 'default = ["test-utils"]' });
    expect(run(rootDefault).output).toContain("default 包含 test-utils");
    const forwarded = makeCrateFixture({
      rootFeaturesExtra: 'default = ["devkit"]\ndevkit = ["ledger-infra/test-utils"]',
    });
    expect(run(forwarded).output).toContain("default 包含 test-utils");
  });
});

describe("check-structure http 投影 feature 门（ADR-0112 / issue #1133）", () => {
  it("真实仓库与骨架夹具默认通过：axum optional + http 门 + default 不含 http + 域侧不启用", () => {
    expect(run([]).output).toContain("http 投影 feature 门");
    expect(run(makeCrateFixture()).status).toBe(0);
  });

  it("infra axum 依赖摘掉 optional → 红（裸依赖即无条件编入 axum）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra":
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[features]\nhttp = ["dep:axum"]\n\n' +
          '[dependencies]\naxum = "0.8"\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("http 投影 feature 门");
    expect(r.output).toContain("optional");
  });

  it("http feature 未转发 dep:axum → 红（门与依赖面脱钩，门形同虚设）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/infra":
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          "[features]\nhttp = []\n\n" +
          '[dependencies]\naxum = { version = "0.8", optional = true }\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("dep:axum");
  });

  it("error.rs impl 摘掉 cfg 门 → 红（删除 cfg 门即变红）", () => {
    const args = makeCrateFixture({
      infraErrorRs:
        "pub struct AppError;\nimpl axum::response::IntoResponse for AppError {\n    fn into_response(self) -> axum::response::Response {}\n}\n",
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("http 投影 feature 门");
    expect(r.output).toContain("cfg 门");
  });

  it("impl 前只有普通注释 → 仍红（注释不构成门）", () => {
    const args = makeCrateFixture({
      infraErrorRs:
        "pub struct AppError;\n// 仅注释说明，不构成门\nimpl axum::response::IntoResponse for AppError {\n    fn into_response(self) -> axum::response::Response {}\n}\n",
    });
    expect(run(args).status).toBe(1);
  });

  it('反向门 #[cfg(not(feature = "http"))] → 红（feature 开启反而消失）', () => {
    const args = makeCrateFixture({
      infraErrorRs:
        'pub struct AppError;\n#[cfg(not(feature = "http"))]\nimpl axum::response::IntoResponse for AppError {\n    fn into_response(self) -> axum::response::Response {}\n}\n',
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("http 投影 feature 门");
  });

  it("rustfmt 拆行的多行 cfg 门 → 绿（属性链解析读到配对闭合为止，#1469）", () => {
    const args = makeCrateFixture({
      infraErrorRs:
        'pub struct AppError;\n#[cfg(all(\n    feature = "http",\n    target_os = "macOS",\n))]\nimpl axum::response::IntoResponse for AppError {\n    fn into_response(self) -> axum::response::Response {}\n}\n',
    });
    expect(run(args).status).toBe(0);
  });

  it("多行反向门 #[cfg(not(…))] → 仍红（多行解析不弱化反向门判定，#1469）", () => {
    const args = makeCrateFixture({
      infraErrorRs:
        'pub struct AppError;\n#[cfg(not(\n    feature = "http",\n))]\nimpl axum::response::IntoResponse for AppError {\n    fn into_response(self) -> axum::response::Response {}\n}\n',
    });
    expect(run(args).status).toBe(1);
  });

  it("infra / 根包 [features] default 含 http → 红（默认 feature 即生产编入）", () => {
    const infraDefault = makeCrateFixture({
      memberManifests: {
        "crates/infra":
          '[package]\nname = "ledger-infra"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[features]\nhttp = ["dep:axum"]\ndefault = ["http"]\n\n' +
          '[dependencies]\naxum = { version = "0.8", optional = true }\n\n[lints]\nworkspace = true\n',
      },
    });
    expect(run(infraDefault).output).toContain("default 包含 http");
    const rootDefault = makeCrateFixture({ rootFeaturesExtra: 'default = ["http"]' });
    expect(run(rootDefault).output).toContain("default 包含 http");
  });

  it("域侧成员生产依赖对 ledger-infra 启用 http → 红（域侧引入 axum）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/sync-protocol":
          '[package]\nname = "ledger-sync-protocol"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[dependencies]\nledger-infra = { path = "../infra", features = ["http"] }\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("http 投影 feature 门");
    expect(r.output).toContain("域侧");
  });

  it("域侧成员直接声明 axum 生产依赖 → 红（不只经 ledger-infra/http 一条路）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/sync-protocol":
          '[package]\nname = "ledger-sync-protocol"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[dependencies]\nledger-infra = { path = "../infra" }\naxum = "0.8"\n\n[lints]\nworkspace = true\n',
      },
    });
    const r = run(args);
    expect(r.status).toBe(1);
    expect(r.output).toContain("直接声明 axum");
  });

  it("域侧成员仅 dev-dependencies 声明 axum → 绿（测试专用边不在此限）", () => {
    const args = makeCrateFixture({
      memberManifests: {
        "crates/sync-protocol":
          '[package]\nname = "ledger-sync-protocol"\nversion = "0.6.0"\nedition = "2024"\n\n' +
          '[dependencies]\nledger-infra = { path = "../infra" }\n\n' +
          '[dev-dependencies]\naxum = "0.8"\n\n[lints]\nworkspace = true\n',
      },
    });
    expect(run(args).status).toBe(0);
  });
});

describe("check-structure 当期入口调用方闭集（ADR-0011 决策 3 + 2026-09-22 修订 ① / #1692）", () => {
  it("真实仓库与骨架夹具默认通过：在册成员全部在册且恰有调用", () => {
    const real = run([]);
    expect(real.status).toBe(0);
    expect(real.output).toContain(
      `当期入口调用方闭集 ${CONVERT_CURRENT_CALLERS.length} 成员全在册`,
    );
    expect(run(makeCrateFixture()).status).toBe(0);
  });

  it("白名单外生产文件调用当期入口 → 红并定位文件行号（白名单外即红）", () => {
    for (const [label, src] of [
      [
        "convert_to_native_current",
        'pub fn probe() { amount::convert_to_native_current(conn, 1, "CNY") }\n',
      ],
      [
        "convert_to_currency_current",
        'pub fn probe() { amount::convert_to_currency_current(conn, 1, "USD", "CNY") }\n',
      ],
    ] as const) {
      const r = run(fixtureWith(accountsCase({ "core.rs": src })));
      expect(r.status, `${label} 应拦截`).toBe(1);
      expect(r.output).toContain("当期入口调用方闭集");
      expect(r.output).toContain("crates/accounts/src/core.rs:1");
    }
  });

  it("turbofish 与跨行左括号调用当期入口同样拦截 → 红", () => {
    for (const [label, src] of [
      ["turbofish", 'pub fn probe() { amount::convert_to_native_current::<C>(conn, 1, "CNY") }\n'],
      ["跨行括号", 'pub fn probe() { amount::convert_to_native_current\n  (conn, 1, "CNY") }\n'],
    ] as const) {
      const r = run(fixtureWith(accountsCase({ "core.rs": src })));
      expect(r.status, `${label} 应拦截`).toBe(1);
      expect(r.output).toContain("当期入口调用方闭集");
    }
  });

  it("注释与字符串里的提及 → 绿（掩码后不构成调用）", () => {
    const r = run(
      fixtureWith(
        accountsCase({
          "core.rs": '// convert_to_native_current(conn, 1, "CNY")\npub fn stub() {}\n',
        }),
      ),
    );
    expect(r.status).toBe(0);
  });

  it("`fn` 定义面 → 绿（定义不是调用）", () => {
    const r = run(
      fixtureWith(
        accountsCase({
          "core.rs":
            "pub fn convert_to_native_current(c: &C, a: i64, s: &str) -> i64 { a }\npub fn stub() {}\n",
        }),
      ),
    );
    expect(r.status).toBe(0);
  });

  it("测试路径豁免 → 绿（/tests/ 路径约定，ADR-0112 同规）", () => {
    const r = run(fixtureWith(accountsCase({ "tests/amount.rs": CONVERT_CALL_STUB })));
    expect(r.status).toBe(0);
  });

  it("在册成员文件缺失 → 红（清单漂移 fail loud）", () => {
    const r = run(makeCrateFixture({ omitConvertCallers: ["crates/scheduled/src/spend.rs"] }));
    expect(r.status).toBe(1);
    expect(r.output).toContain("在册成员文件不存在");
    expect(r.output).toContain("crates/scheduled/src/spend.rs");
  });

  it("在册成员零调用 → 红（拒绝空集假绿：符号改名/调用全删不静默过）", () => {
    const r = run(
      makeCrateFixture({
        convertCallerContent: { "crates/dashboard/src/lib.rs": STUB },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("在册成员零调用");
    expect(r.output).toContain("crates/dashboard/src/lib.rs");
  });
});

describe("check-structure 发布包辅助二进制 feature 门（issue #2228）", () => {
  it("真实仓库与骨架夹具默认通过：非主 bin 均声明非默认 required-features", () => {
    const real = run([]);
    expect(real.status).toBe(0);
    expect(real.output).toContain("发布包辅助二进制 feature 门");
    expect(run(makeCrateFixture()).status).toBe(0);
  });

  it("自动发现的 src/bin/helper/main.rs 未声明 required-features → 红", () => {
    const r = run(
      makeCrateFixture({
        rootBinFiles: { "src/bin/helper/main.rs": "fn main() {}\n" },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("发布包辅助二进制 feature 门");
    expect(r.output).toContain("helper");
  });

  it("自动发现的 src/bin/helper.rs 未声明 required-features → 红", () => {
    const r = run(
      makeCrateFixture({
        rootBinFiles: { "src/bin/helper.rs": "fn main() {}\n" },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("发布包辅助二进制 feature 门");
    expect(r.output).toContain("helper");
  });

  it("显式 [[bin]] 缺少 required-features 或为空数组 → 红", () => {
    const missing = run(
      makeCrateFixture({
        rootManifestExtra: ["[[bin]]", 'name = "helper"', 'path = "src/bin/helper/main.rs"'].join(
          "\n",
        ),
        rootBinFiles: { "src/bin/helper/main.rs": "fn main() {}\n" },
      }),
    );
    expect(missing.status).toBe(1);
    expect(missing.output).toContain("发布包辅助二进制 feature 门");
    expect(missing.output).toContain("helper");

    const empty = run(
      makeCrateFixture({
        rootManifestExtra: [
          "[[bin]]",
          'name = "helper"',
          'path = "src/bin/helper/main.rs"',
          "required-features = []",
        ].join("\n"),
        rootBinFiles: { "src/bin/helper/main.rs": "fn main() {}\n" },
      }),
    );
    expect(empty.status).toBe(1);
    expect(empty.output).toContain("发布包辅助二进制 feature 门");
    expect(empty.output).toContain("helper");
  });

  it("required-features 被 default 直接或传递启用 → 红", () => {
    const direct = run(
      makeCrateFixture({
        rootFeaturesExtra: ["perf-bench = []", 'default = ["perf-bench"]'].join("\n"),
        rootManifestExtra: [
          "[[bin]]",
          'name = "helper"',
          'path = "src/bin/helper/main.rs"',
          'required-features = ["perf-bench"]',
        ].join("\n"),
        rootBinFiles: { "src/bin/helper/main.rs": "fn main() {}\n" },
      }),
    );
    expect(direct.status).toBe(1);
    expect(direct.output).toContain("发布包辅助二进制 feature 门");
    expect(direct.output).toContain("default");

    const transitive = run(
      makeCrateFixture({
        rootFeaturesExtra: [
          "perf-bench = []",
          'all-tools = ["perf-bench"]',
          'default = ["all-tools"]',
        ].join("\n"),
        rootManifestExtra: [
          "[[bin]]",
          'name = "helper"',
          'path = "src/bin/helper/main.rs"',
          'required-features = ["perf-bench"]',
        ].join("\n"),
        rootBinFiles: { "src/bin/helper/main.rs": "fn main() {}\n" },
      }),
    );
    expect(transitive.status).toBe(1);
    expect(transitive.output).toContain("发布包辅助二进制 feature 门");
    expect(transitive.output).toContain("default");
  });

  it("非默认 required-features（含多行数组）→ 绿", () => {
    const r = run(
      makeCrateFixture({
        rootFeaturesExtra: "perf-bench = []",
        rootManifestExtra: [
          "[[bin]]",
          'name = "helper"',
          'path = "src/bin/helper/main.rs"',
          "required-features = [",
          '  "perf-bench",',
          "]",
        ].join("\n"),
        rootBinFiles: { "src/bin/helper/main.rs": "fn main() {}\n" },
      }),
    );
    expect(r.status).toBe(0);
  });

  it("主二进制匹配 default-run 或缺省回退 package.name 时免 gate → 绿", () => {
    const withDefaultRun = run(
      makeCrateFixture({
        rootPackageExtra: 'default-run = "custom-main"',
        rootManifestExtra: ["[[bin]]", 'name = "custom-main"', 'path = "src/main.rs"'].join("\n"),
        rootBinFiles: { "src/main.rs": "fn main() {}\n" },
      }),
    );
    expect(withDefaultRun.status).toBe(0);

    const withoutDefaultRun = run(
      makeCrateFixture({
        rootManifestExtra: ["[[bin]]", 'name = "tauri-app"', 'path = "src/main.rs"'].join("\n"),
        rootBinFiles: { "src/main.rs": "fn main() {}\n" },
      }),
    );
    expect(withoutDefaultRun.status).toBe(0);
  });

  it("单引号 TOML 字符串的 default 与 required-features 同样生效 → 红", () => {
    const r = run(
      makeCrateFixture({
        rootFeaturesExtra: ["perf-bench = []", "default = ['perf-bench']"].join("\n"),
        rootManifestExtra: [
          "[[bin]]",
          "name = 'helper'",
          "path = 'src/bin/helper/main.rs'",
          "required-features = ['perf-bench']",
        ].join("\n"),
        rootBinFiles: { "src/bin/helper/main.rs": "fn main() {}\n" },
      }),
    );
    expect(r.status).toBe(1);
    expect(r.output).toContain("发布包辅助二进制 feature 门");
    expect(r.output).toContain("default");
  });
});
