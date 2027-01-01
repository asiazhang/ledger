export const CI_WORKFLOW_FILE = ".github/workflows/build.yml";

export type GateHostFile = typeof CI_WORKFLOW_FILE;

interface GateHostFileMount {
  readonly file: GateHostFile;
  readonly prefix: string;
  readonly where: string;
}

export type GateBucket = "frontend" | "backend" | "scripts" | "docs" | "ci" | "nsh-ui";

export const GATE_BUCKETS: readonly GateBucket[] = [
  "frontend",
  "backend",
  "scripts",
  "docs",
  "ci",
  "nsh-ui",
];

export interface GateMount {
  readonly id: string;
  readonly triggers: readonly GateBucket[];
  readonly name: string;
  readonly refs: string;
  readonly command: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly lane?: "cargo";
  readonly hosts: readonly GateHostFileMount[];
}

export const CI_NON_GATE_RUNS: readonly string[] = [
  "run: pnpm install --frozen-lockfile",
  'run: echo "version=$(rustc -Vv | sha256sum | cut -c1-16)" >> "$GITHUB_OUTPUT"',
];

export const GATE_MOUNTS: readonly GateMount[] = [
  {
    id: "vue-tsc-scripts",
    triggers: ["frontend", "scripts"],
    name: "守门脚本类型检查（tsc -p tsconfig.scripts.json）",
    refs: "issue #734 / #740 / ADR-0083 / #2525",
    command: [
      "node_modules/.bin/tsc",
      "-p",
      "tsconfig.scripts.json",
      "--noEmit",
      "--incremental",
      "--tsBuildInfoFile",
      "node_modules/.cache/tsc.scripts.tsbuildinfo",
    ],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: pnpm exec tsc -p tsconfig.scripts.json --noEmit",
        where: ".github/workflows/build.yml frontend job",
      },
    ],
  },
  {
    id: "oxlint",
    triggers: ["frontend", "scripts", "nsh-ui"],
    name: "前端 lint（oxlint）",
    refs: "issue #743",
    command: ["node_modules/.bin/oxlint", "--deny-warnings"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: pnpm exec oxlint --deny-warnings",
        where: ".github/workflows/build.yml frontend job",
      },
    ],
  },
  {
    id: "oxfmt",
    triggers: ["frontend", "scripts", "nsh-ui"],
    name: "前端格式检查（oxfmt）",
    refs: "issue #1519",
    command: ["node_modules/.bin/oxfmt", "--check", "."],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: pnpm exec oxfmt --check .",
        where: ".github/workflows/build.yml frontend job",
      },
    ],
  },
  {
    id: "clippy",
    triggers: ["backend"],
    name: "Rust clippy",
    refs: "issue #1087（--workspace 范围；门槛本体早于 issue 化）",
    command: [
      "cargo",
      "clippy",
      "--workspace",
      "--all-targets",
      "--all-features",
      "--",
      "-D",
      "warnings",
    ],
    cwd: "backend",
    lane: "cargo",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/affected-packages.ts clippy",
        where: ".github/workflows/build.yml backend-lint job",
      },
    ],
  },
  {
    id: "cargo-check-infra",
    triggers: ["backend"],
    name: "Rust gate-off 编译检查（ledger-infra 默认 feature）",
    refs: "issue #1133 / #1473",
    command: ["cargo", "check", "-p", "ledger-infra"],
    cwd: "backend",
    lane: "cargo",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: cargo check -p ledger-infra",
        where: ".github/workflows/build.yml backend-lint job",
      },
    ],
  },
  {
    id: "cargo-check-app-core",
    triggers: ["backend"],
    name: "Rust gate-off 编译检查（ledger-app-core 默认双关）",
    refs: "ADR-0163",
    command: ["cargo", "check", "--no-default-features", "-p", "ledger-app-core"],
    cwd: "backend",
    lane: "cargo",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: cargo check --no-default-features -p ledger-app-core",
        where: ".github/workflows/build.yml backend-lint job",
      },
    ],
  },
  {
    id: "cargo-check-app-core-api-server",
    triggers: ["backend"],
    name: "Rust 单开编译检查（ledger-app-core api-server）",
    refs: "ADR-0163",
    command: ["cargo", "check", "-p", "ledger-app-core", "--features", "api-server"],
    cwd: "backend",
    lane: "cargo",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: cargo check -p ledger-app-core --features api-server",
        where: ".github/workflows/build.yml backend-lint job",
      },
    ],
  },
  {
    id: "cargo-check-app-core-local-agent",
    triggers: ["backend"],
    name: "Rust 单开编译检查（ledger-app-core local-agent）",
    refs: "ADR-0163",
    command: ["cargo", "check", "-p", "ledger-app-core", "--features", "local-agent"],
    cwd: "backend",
    lane: "cargo",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: cargo check -p ledger-app-core --features local-agent",
        where: ".github/workflows/build.yml backend-lint job",
      },
    ],
  },
  {
    id: "cargo-fmt",
    triggers: ["backend"],
    name: "Rust 格式检查（cargo fmt）",
    refs: "issue #1087（--all 范围；门槛本体早于 issue 化）",
    command: ["cargo", "fmt", "--all", "--", "--check"],
    cwd: "backend",
    lane: "cargo",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: cargo fmt --all --check",
        where: ".github/workflows/build.yml backend-lint job",
      },
    ],
  },
  {
    id: "rustdoc-infra",
    triggers: ["backend"],
    name: "基础设施 rustdoc 门禁（cargo doc -D warnings）",
    refs: "issue #1139",
    command: ["cargo", "doc", "-p", "ledger-infra", "--no-deps"],
    cwd: "backend",
    env: { RUSTDOCFLAGS: "-D warnings" },
    lane: "cargo",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: RUSTDOCFLAGS='-D warnings' cargo doc -p ledger-infra --no-deps",
        where: ".github/workflows/build.yml backend-lint job",
      },
    ],
  },
  {
    id: "check-docs",
    triggers: ["docs", "scripts"],
    name: "文档一致性检查（check-docs.sh）",
    refs: "issue #166 起（八项校验逐票增补；⑨ Migration 索引门随 #2199 退役）",
    command: ["./scripts/check-docs.sh"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: ./scripts/check-docs.sh",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-versions",
    triggers: ["frontend", "backend", "scripts", "ci"],
    name: "版本元数据一致性检查（check-versions）",
    refs: "issue #1957",
    command: ["bun", "scripts/check-versions.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-versions.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-structure",
    triggers: ["backend", "scripts"],
    name: "结构守门检查（check-structure）",
    refs: "spec #1086 / ADR-0112",
    command: ["bun", "scripts/check-structure.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-structure.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-frontend-structure",
    triggers: ["frontend", "scripts"],
    name: "前端 workspace 结构守门（check-frontend-structure）",
    refs: "issue #1149 / spec #1148",
    command: ["bun", "scripts/check-frontend-structure.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-frontend-structure.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-infra-dml",
    triggers: ["backend", "scripts"],
    name: "基础设施账本数据表 DML 禁令（check-infra-dml）",
    refs: "issue #1135 / ADR-0112",
    command: ["bun", "scripts/check-infra-dml.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-infra-dml.ts",
        where: ".github/workflows/build.yml gates job（issue #1682 CI 补齐）",
      },
    ],
  },
  {
    id: "check-invariants",
    triggers: ["backend", "scripts"],
    name: "余额缓存不变量守门（check-invariants）",
    refs: "issue #2233 / ADR-0067",
    command: ["bun", "scripts/check-invariants.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-invariants.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-eastmoney-residue",
    triggers: ["frontend", "backend", "scripts"],
    name: "东财行情面端点零残留源码扫描（check-eastmoney-residue）",
    refs: "issue #1572 / ADR-0130 守门判据①",
    command: ["bun", "scripts/check-eastmoney-residue.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-eastmoney-residue.ts",
        where: ".github/workflows/build.yml gates job（issue #1682 CI 补齐）",
      },
    ],
  },
  {
    id: "check-demo-snapshot",
    triggers: ["backend", "nsh-ui", "scripts"],
    name: "演示账本快照 schema 版本守门（check-demo-snapshot）",
    refs: "ADR-0162",
    command: ["bun", "scripts/check-demo-snapshot.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-demo-snapshot.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-background-services",
    triggers: ["backend", "scripts"],
    name: "后台服务成对拉起守门（check-background-services）",
    refs: "issue #961",
    command: ["bun", "scripts/check-background-services.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-background-services.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-i18n-keys",
    triggers: ["nsh-ui", "scripts"],
    name: "i18n key 全等检查（check-i18n-keys）",
    refs: "issue #342 / ADR-0049 / #1188",
    command: ["bun", "scripts/check-i18n-keys.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-i18n-keys.ts",
        where: ".github/workflows/build.yml gates job（issue #1682 CI 补齐）",
      },
    ],
  },
  {
    id: "check-test-support",
    triggers: ["backend", "scripts"],
    name: "Rust 测试守门（check-test-support）",
    refs: "issue #752 / #758 / ADR-0087",
    command: ["bun", "scripts/check-test-support.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-test-support.ts",
        where: ".github/workflows/build.yml gates job（issue #1682 CI 补齐）",
      },
    ],
  },
  {
    id: "test-exec-check",
    triggers: ["backend", "scripts"],
    name: "测试执行覆盖守门（test-exec check）",
    refs: "issue #1112 / spec #1086",
    command: ["bun", "scripts/test-exec.ts", "check"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/test-exec.ts check",
        where: ".github/workflows/build.yml gates job",
      },
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/test-exec.ts run",
        where: ".github/workflows/build.yml backend job",
      },
    ],
  },
  {
    id: "check-comment-gate",
    triggers: ["frontend", "backend", "scripts", "ci", "nsh-ui"],
    name: "注释禁令棘轮守门（check-comment-gate）",
    refs: "issue #2202 / ADR-0145",
    command: ["bun", "scripts/check-comment-gate.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-comment-gate.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "nsh-cargo-fmt",
    triggers: ["nsh-ui"],
    name: "NSH 原生扩展格式检查（ledger-native cargo fmt）",
    refs: "issue #2712 / spec #2706",
    command: [
      "cargo",
      "fmt",
      "--manifest-path",
      "ext/ledger-native/Cargo.toml",
      "--all",
      "--check",
    ],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: cargo fmt --manifest-path ext/ledger-native/Cargo.toml --all --check",
        where: ".github/workflows/build.yml nsh-ui job",
      },
    ],
  },
  {
    id: "nsh-clippy",
    triggers: ["nsh-ui"],
    name: "NSH 原生扩展 Clippy 检查（ledger-native clippy）",
    refs: "issue #2712 / spec #2706",
    command: ["cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings"],
    cwd: "ext/ledger-native",
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: cargo clippy --workspace --all-targets -- -D warnings",
        where: ".github/workflows/build.yml nsh-ui job",
      },
    ],
  },
  {
    id: "nsh-check",
    triggers: ["nsh-ui"],
    name: "NSH UI 检查（nsh check）",
    refs: "issue #2646 / ADR-0155",
    command: ["nsh", "check"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: nsh check",
        where: ".github/workflows/build.yml nsh-ui job",
      },
    ],
  },
  {
    id: "check-nsh-ui-isolation",
    triggers: ["nsh-ui", "scripts"],
    name: "NSH UI 零内部 HTTP 隔离守门（check-nsh-ui-isolation）",
    refs: "issue #2648 / ADR-0155 / ADR-0147",
    command: ["bun", "scripts/check-nsh-ui-isolation.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-nsh-ui-isolation.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-nsh-ui-guards",
    triggers: ["nsh-ui", "scripts"],
    name: "NSH UI 控件对齐守门（check-nsh-ui-guards）",
    refs: "ADR-0155",
    command: ["bun", "scripts/check-nsh-ui-guards.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-nsh-ui-guards.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-ui-copy",
    triggers: ["nsh-ui", "scripts"],
    name: "UI 文案守门（check-ui-copy）",
    refs: "禁止 UI 文案暴露 ADR / issue 编号 / 内部工程术语",
    command: ["bun", "scripts/check-ui-copy.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-ui-copy.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "bun-test-scripts",
    triggers: ["scripts", "ci"],
    name: "守门脚本测试（bun test --parallel scripts/）",
    refs: "issue #1991 / ADR-0083",
    command: ["bun", "test", "--parallel", "scripts/"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun test --parallel scripts/",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
];
