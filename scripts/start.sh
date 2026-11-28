#!/usr/bin/env sh
set -eu
cd -- "$(dirname -- "$0")/.."
umask 077
export PYTHONDONTWRITEBYTECODE=1
exec python3 -m littlesteps serve "$@"
