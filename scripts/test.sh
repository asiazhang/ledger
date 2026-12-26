#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if ! command -v bun >/dev/null 2>&1; then
  echo "✗ 未检测到 bun：测试执行器以 Bun 运行时执行（ADR-0083），请安装 bun（CI 固定 1.5.0）后重试" >&2
  exit 1
fi

full=0
forward_args=""
while [ $# -gt 0 ]; do
  case "$1" in
    --full)
      full=1
      shift
      ;;
    --package | --filter)
      if [ $# -lt 2 ]; then
        echo "用法: ./scripts/test.sh [--full] [--package <name>]... [--filter <substr>]..." >&2
        exit 2
      fi
      forward_args="$forward_args $1 $2"
      shift 2
      ;;
    *)
      echo "用法: ./scripts/test.sh [--full] [--package <name>]... [--filter <substr>]..." >&2
      exit 2
      ;;
  esac
done

selected_args=""
if [ "$full" = 1 ]; then
  selected_args="--all"
fi

selected_buckets=" $(bun scripts/change-scope.ts $selected_args --buckets) "

case "$selected_buckets" in
  *" frontend "*)
    frontend_test_files=$(bun scripts/change-scope.ts $selected_args --paths 2>/dev/null | grep -E '^(src|packages)/.*\.test\.ts$' || true)
    if [ -n "$frontend_test_files" ]; then
      echo "▶ 前端定向测试（变动的测试文件）"
      ./node_modules/.bin/vitest run $frontend_test_files
    fi
    ;;
esac

case "$selected_buckets" in
  *" backend "*)
    ;;
  *)
    echo "skip Rust 测试（变动集未含 backend 桶；如需全量运行请加 --full）"
    exit 0
    ;;
esac

bun scripts/test-exec.ts check

if [ "$full" = 1 ]; then
  bun scripts/test-exec.ts run --all $forward_args
elif [ -n "$forward_args" ]; then
  bun scripts/test-exec.ts run $forward_args
else
  bun scripts/test-exec.ts run --scoped
fi

( cd src-tauri && cargo test --workspace --doc )
