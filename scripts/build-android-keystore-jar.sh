#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"

if [[ -z "$SDK_ROOT" ]]; then
  echo "ANDROID_HOME or ANDROID_SDK_ROOT is required" >&2
  exit 1
fi

ANDROID_JAR="$SDK_ROOT/platforms/android-36/android.jar"
if [[ ! -f "$ANDROID_JAR" ]]; then
  ANDROID_JAR="$(find "$SDK_ROOT/platforms" -maxdepth 2 -name android.jar 2>/dev/null | sort -V | tail -n 1 || true)"
fi

if [[ -z "$ANDROID_JAR" || ! -f "$ANDROID_JAR" ]]; then
  echo "android.jar not found under $SDK_ROOT/platforms" >&2
  exit 1
fi

JAVAC_BIN="${JAVA_HOME:+$JAVA_HOME/bin/}javac"
JAR_BIN="${JAVA_HOME:+$JAVA_HOME/bin/}jar"

SRC_DIR="$ROOT_DIR/android/java/src"
CLASSES_DIR="$ROOT_DIR/android/build/classes"
OUT_JAR="$ROOT_DIR/android/libs/ledger-keystore.jar"

rm -rf "$CLASSES_DIR"
mkdir -p "$CLASSES_DIR" "$(dirname "$OUT_JAR")"

JAVA_FILES=()
while IFS= read -r file; do
  JAVA_FILES+=("$file")
done < <(find "$SRC_DIR" -name '*.java' | sort)
if [[ ${#JAVA_FILES[@]} -eq 0 ]]; then
  echo "no Java source files found under $SRC_DIR" >&2
  exit 1
fi

"$JAVAC_BIN" \
  --release 11 \
  -Xlint:all \
  -Werror \
  -classpath "$ANDROID_JAR" \
  -d "$CLASSES_DIR" \
  "${JAVA_FILES[@]}"

"$JAR_BIN" cf "$OUT_JAR" -C "$CLASSES_DIR" .
echo "built $OUT_JAR"
