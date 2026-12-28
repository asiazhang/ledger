#!/bin/sh
set -eu
cd "$(dirname "$0")/../apps/nsh-ui"
exec nsh build --release
