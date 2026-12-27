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
    id: "frontend-build",
    triggers: ["frontend"],
    name: "前端构建（pnpm run build）",
    refs: "CI frontend job 既有构建步；#2529 vanilla-extract 选择器错误本地漏检（vue-tsc/vitest 不编译样式选择器）后并入本地门禁",
    command: ["pnpm", "run", "build"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: pnpm run build",
        where: ".github/workflows/build.yml frontend job",
      },
    ],
  },
  {
    id: "vue-tsc",
    triggers: ["frontend"],
    name: "前端类型检查（vue-tsc）",
    refs: "仓库既有门槛（早于 issue 化，无单票出处）",
    command: [
      "node_modules/.bin/vue-tsc",
      "--noEmit",
      "--incremental",
      "--tsBuildInfoFile",
      "node_modules/.cache/vue-tsc.app.tsbuildinfo",
    ],
    hosts: [],
  },
  {
    id: "vue-tsc-scripts",
    triggers: ["frontend", "scripts"],
    name: "守门脚本与测试类型检查（vue-tsc -p tsconfig.scripts.json）",
    refs: "issue #734 / #740 / ADR-0083 / #2525",
    command: [
      "node_modules/.bin/vue-tsc",
      "-p",
      "tsconfig.scripts.json",
      "--noEmit",
      "--incremental",
      "--tsBuildInfoFile",
      "node_modules/.cache/vue-tsc.scripts.tsbuildinfo",
    ],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: pnpm exec vue-tsc -p tsconfig.scripts.json --noEmit",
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
    cwd: "src-tauri",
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
    cwd: "src-tauri",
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
    id: "cargo-fmt",
    triggers: ["backend"],
    name: "Rust 格式检查（cargo fmt）",
    refs: "issue #1087（--all 范围；门槛本体早于 issue 化）",
    command: ["cargo", "fmt", "--all", "--", "--check"],
    cwd: "src-tauri",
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
    cwd: "src-tauri",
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
    id: "check-commands",
    triggers: ["frontend", "backend", "scripts"],
    name: "命令注册一致性检查（check-commands）",
    refs: "issue #315 / ADR-0047 / #1398",
    command: ["bun", "scripts/check-commands.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-commands.ts",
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
    id: "check-csp",
    triggers: ["backend", "scripts"],
    name: "WebView CSP 限制性基线守门（check-csp）",
    refs: "issue #2294 / ADR-0148",
    command: ["bun", "scripts/check-csp.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-csp.ts",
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
    id: "check-style-blocks",
    triggers: ["frontend", "scripts"],
    name: "样式块守门（check-style-blocks）",
    refs: "issue #888 / ADR-0093",
    command: ["bun", "scripts/check-style-blocks.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-style-blocks.ts",
        where: ".github/workflows/build.yml gates job（issue #1682 CI 补齐）",
      },
    ],
  },
  {
    id: "check-i18n-keys",
    triggers: ["frontend", "scripts"],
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
    id: "check-dialog-forms",
    triggers: ["frontend", "scripts"],
    name: "弹窗表单节奏守门（check-dialog-forms）",
    refs: "issue #804",
    command: ["bun", "scripts/check-dialog-forms.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-dialog-forms.ts",
        where: ".github/workflows/build.yml gates job（issue #1682 CI 补齐）",
      },
    ],
  },
  {
    id: "check-test-stubs",
    triggers: ["frontend", "scripts"],
    name: "测试桩守门（check-test-stubs）",
    refs: "issue #725 / #750 / #822",
    command: ["bun", "scripts/check-test-stubs.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-test-stubs.ts",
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
    id: "check-async-guards",
    triggers: ["frontend", "scripts"],
    name: "前端异步守门（check-async-guards）",
    refs: "issue #1039 / #1008 决议 4",
    command: ["bun", "scripts/check-async-guards.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-async-guards.ts",
        where: ".github/workflows/build.yml gates job",
      },
    ],
  },
  {
    id: "check-ui-guards",
    triggers: ["frontend", "scripts"],
    name: "前端 UI 与收口守门（check-ui-guards）",
    refs: "issue #2232 / spec #2230",
    command: ["bun", "scripts/check-ui-guards.ts"],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix: "run: bun scripts/check-ui-guards.ts",
        where: ".github/workflows/build.yml gates job",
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
      "apps/nsh-ui/ext/ledger-native/Cargo.toml",
      "--all",
      "--check",
    ],
    hosts: [
      {
        file: CI_WORKFLOW_FILE,
        prefix:
          "run: cargo fmt --manifest-path apps/nsh-ui/ext/ledger-native/Cargo.toml --all --check",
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
    cwd: "apps/nsh-ui/ext/ledger-native",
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
    cwd: "apps/nsh-ui",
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
