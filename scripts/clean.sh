#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

echo "▶ 清理 NSH 产物 (.nsh, app/.nsh, ext/ledger-native/target)"
rm -rf .nsh app/.nsh ext/ledger-native/target

echo "▶ 清理 Rust target (cargo clean)"
( cd backend && cargo clean )

echo "✅ 清理完成"
