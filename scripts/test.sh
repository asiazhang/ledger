#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if ! command -v bun >/dev/null 2>&1; then
  echo "✗ 未检测到 bun：测试执行器以 Bun 运行时执行（ADR-0083），请安装 bun（CI 固定 1.4.4）后重试" >&2
  exit 1
fi

selected_args=""
for arg in "$@"; do
  case "$arg" in
    --full) selected_args="--all" ;;
    *)
      echo "用法: ./scripts/test.sh [--full]" >&2
      exit 2
      ;;
  esac
done

selected_buckets=" $(bun scripts/change-scope.ts $selected_args --buckets) "

case "$selected_buckets" in
  *" backend "*)
    ;;
  *)
    echo "skip Rust 测试（变动集未含 backend 桶；如需全量运行请加 --full）"
    exit 0
    ;;
esac

bun scripts/test-exec.ts check

bun scripts/test-exec.ts

( cd src-tauri && cargo test --workspace --test e2e )

( cd src-tauri && cargo test --workspace --doc )
