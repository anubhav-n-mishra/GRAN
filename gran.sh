#!/bin/sh
set -eu
GRAN_HOME=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
export GRAN_HOME
exec node "$GRAN_HOME/selfhost/seed.cjs" "$@"
