#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
exec nsh build --release
