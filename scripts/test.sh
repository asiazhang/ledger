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

run_backend=0
run_nsh_ui=0
case "$selected_buckets" in
  *" backend "*) run_backend=1 ;;
esac
case "$selected_buckets" in
  *" nsh-ui "*) run_nsh_ui=1 ;;
esac

if [ "$run_backend" = 0 ] && [ "$run_nsh_ui" = 0 ]; then
  echo "skip 测试（变动集未含 backend / nsh-ui 桶；如需全量运行请加 --full）"
  exit 0
fi

if [ "$run_backend" = 1 ]; then
  bun scripts/test-exec.ts check

  if [ "$full" = 1 ]; then
    bun scripts/test-exec.ts run --all $forward_args
  elif [ -n "$forward_args" ]; then
    bun scripts/test-exec.ts run $forward_args
  else
    bun scripts/test-exec.ts run --scoped
  fi

  ( cd src-tauri && cargo test --workspace --doc )
fi

if [ "$run_nsh_ui" = 1 ]; then
  if [ -n "$forward_args" ]; then
    echo "skip nsh test（指定了 --package/--filter，仅跑 Rust 过滤项）"
  elif ! command -v nsh >/dev/null 2>&1; then
    echo "✗ 未检测到 nsh：无法运行 apps/nsh-ui 测试，请安装 nsh CLI（CI 版本见 .github/workflows/build.yml）后重试" >&2
    exit 1
  else
    ( cd apps/nsh-ui && nsh test )
  fi
fi
