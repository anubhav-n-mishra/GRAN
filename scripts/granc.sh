#!/bin/sh
# Optional assembly comparison using GNU as and the system static linker.
set -eu
[ "$#" -eq 2 ] || { echo "usage: granc.sh SOURCE.gran OUTPUT" >&2; exit 2; }
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export GRAN_HOME="$root"
out=$2
case "$out" in /*) ;; *) out="$PWD/$out";; esac
work=$(mktemp -d "$out.build.XXXXXX")
trap 'rm -rf "$work"' EXIT
"${GRAN_DRIVER:-$root/target/portable/gran-x64}" build --asm-x64-linux "$1" -o "$work/program.s"
as --64 "$work/program.s" -o "$work/program.o"
"${CC:-gcc}" -static -no-pie -Wl,-z,noexecstack -o "$work/app" \
    "$work/program.o" "$root/target/portable/host.o" -lm -pthread
ln -T "$work/app" "$out"
