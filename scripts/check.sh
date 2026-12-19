#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if ! command -v bun >/dev/null 2>&1; then
  echo "✗ 未检测到 bun：守门脚本以 Bun 运行时执行（ADR-0083），请安装 bun（CI 固定 1.4.4）后重试" >&2
  exit 1
fi

selected_args=""
for arg in "$@"; do
  case "$arg" in
    --full) selected_args="--all" ;;
    *)
      echo "用法: ./scripts/check.sh [--full]" >&2
      exit 2
      ;;
  esac
done

selected_gates=" $(bun scripts/change-scope.ts $selected_args --gates) "

if [ -z "$(printf %s "$selected_gates" | tr -d ' ')" ]; then
  echo "✅ 无变动，无门入选"
  exit 0
fi

gate_selected() {
  case "$selected_gates" in
    *" $1 "*)
      echo "▶ $2 ($1)"
      return 0
      ;;
    *)
      echo "skip $1（未入选：变动集未含其触发桶）"
      return 1
      ;;
  esac
}

gate_selected vue-tsc "前端类型检查" && pnpm exec vue-tsc --noEmit
gate_selected vue-tsc-scripts "守门脚本与测试类型检查" && pnpm exec vue-tsc -p tsconfig.scripts.json --noEmit
gate_selected oxlint "前端 lint" && pnpm exec oxlint --deny-warnings
gate_selected oxfmt "前端格式检查" && pnpm exec oxfmt --check .
gate_selected clippy "Rust clippy" && ( cd src-tauri && cargo clippy --workspace --all-targets --all-features -- -D warnings )
gate_selected cargo-check-infra "Rust gate-off 编译检查" && ( cd src-tauri && cargo check -p ledger-infra )
gate_selected cargo-fmt "Rust 格式检查" && ( cd src-tauri && cargo fmt --all -- --check )
gate_selected rustdoc-infra "基础设施 rustdoc 门禁" && ( cd src-tauri && RUSTDOCFLAGS='-D warnings' cargo doc -p ledger-infra --no-deps )
gate_selected check-docs "文档一致性检查" && ./scripts/check-docs.sh
gate_selected check-commands "命令注册一致性检查" && bun scripts/check-commands.ts
gate_selected check-versions "版本元数据一致性检查" && bun scripts/check-versions.ts
gate_selected check-structure "结构守门检查" && bun scripts/check-structure.ts
gate_selected check-frontend-structure "前端 workspace 结构守门" && bun scripts/check-frontend-structure.ts
gate_selected check-infra-dml "基础设施账本数据表 DML 禁令" && bun scripts/check-infra-dml.ts
gate_selected check-invariants "余额缓存不变量守门" && bun scripts/check-invariants.ts
gate_selected check-eastmoney-residue "东财行情面端点零残留源码扫描" && bun scripts/check-eastmoney-residue.ts
gate_selected check-csp "WebView CSP 守门检查" && bun scripts/check-csp.ts
gate_selected check-background-services "后台服务成对拉起守门" && bun scripts/check-background-services.ts
gate_selected check-style-blocks "样式块守门检查" && bun scripts/check-style-blocks.ts
gate_selected check-i18n-keys "i18n key 全等检查" && bun scripts/check-i18n-keys.ts
gate_selected check-dialog-forms "弹窗表单节奏守门" && bun scripts/check-dialog-forms.ts
gate_selected check-test-stubs "测试桩守门检查" && bun scripts/check-test-stubs.ts
gate_selected check-test-support "Rust 测试守门检查" && bun scripts/check-test-support.ts
gate_selected test-exec-check "测试执行覆盖守门" && bun scripts/test-exec.ts check
gate_selected check-async-guards "前端异步守门检查" && bun scripts/check-async-guards.ts
gate_selected check-ui-guards "前端 UI 与收口守门检查" && bun scripts/check-ui-guards.ts
gate_selected check-comment-gate "注释禁令棘轮守门" && bun scripts/check-comment-gate.ts
gate_selected bun-test-scripts "守门脚本测试" && bun test scripts/

echo "✅ 所有检查通过"
