#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if ! command -v bun >/dev/null 2>&1; then
  echo "✗ 未检测到 bun：守门脚本以 Bun 运行时执行（ADR-0083），请安装 bun（CI 固定 1.4.4）后重试" >&2
  exit 1
fi

exec bun scripts/check.ts "$@"
