#!/bin/sh
# Build a relocatable runtime once. The kernel, C startup and library must
# all target Linux x86-64. No compiler driver participates in later links.
set -eu
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Linux x86_64" || { echo "requires Linux x86-64" >&2; exit 1; }
cc=${CC:-gcc}
mkdir -p target/portable
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
set -- -std=c11 -O2 -fno-pie
if [ "${GRAN_GC_STRESS:-0}" = 1 ]; then set -- "$@" -DGRAN_GC_STRESS; fi
if [ -n "${GRAN_SQLITE_OBJECT:-}" ]; then set -- "$@" -DGRAN_STATIC_SQLITE; fi
"$cc" "$@" -c selfhost/machine.c -o "$work/runtime.o"
set -- "$work/runtime.o"
if [ -n "${GRAN_SQLITE_OBJECT:-}" ]; then set -- "$@" "$GRAN_SQLITE_OBJECT"; fi
# Keep the system startup objects, libc and its IFUNC relocations out of the
# partial link. Let the platform driver resolve them in the final static link.
ld -r -o "$work/host.o" "$@"
printf '.section .gran,"ax"\n.globl g_main\ng_main: ret\n' | as --64 -o "$work/entry.o"
"$cc" -static -no-pie -Wl,-z,noexecstack,--section-start=.gran=0x1000000 \
    -o "$work/host" "$work/entry.o" "$work/host.o" -lm -pthread
# Exercise startup, the stub and shutdown before exporting any runtime bytes.
"$work/host"
node scripts/prepare-runtime.mjs "$work/host" "$work/linux-x64.grt"
mv "$work/host.o" target/portable/host.o
mv "$work/linux-x64.grt" target/portable/linux-x64.grt
node --input-type=module -e 'import {recordRuntime} from "./scripts/runtime-record.mjs";
    recordRuntime("linux-x64",process.argv[1],process.argv[2]);' "$cc" "${GRAN_SQLITE_OBJECT:-}"
