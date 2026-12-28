#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

echo "▶ 清理 NSH 产物 (apps/nsh-ui/.nsh, apps/nsh-ui/ext/ledger-native/target)"
rm -rf apps/nsh-ui/.nsh apps/nsh-ui/ext/ledger-native/target

echo "▶ 清理 Rust target (cargo clean)"
( cd src-tauri && cargo clean )

echo "✅ 清理完成"
