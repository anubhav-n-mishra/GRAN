#!/bin/sh
# Exercise two trusted Git archives on Linux without changing the user install.
set -eu
[ "$#" -eq 2 ] || { echo "usage: sh scripts/rollback.sh previous.tar candidate.tar" >&2; exit 2; }
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
unset GRAN_TARGET
for version in previous candidate; do
  mkdir "$root/$version"
  tar -xf "$1" -C "$root/$version"
  shift
  (cd "$root/$version" && cargo build --release --locked --target-dir build)
done
cd "$root"
cmp -s previous/build/release/gran candidate/build/release/gran && {
  echo 'Expected distinct builds for this drill' >&2
  exit 1
}
printf '%s\n' 'fn main() { print(6 * 7); }' > smoke.gran
for version in previous candidate previous; do
  ln -s "$version/build/release/gran" pending
  mv -Tf pending gran
  cmp gran "$version/build/release/gran"
  ./gran --version
  result=$(./gran run --reference smoke.gran)
  [ "$result" = 42 ]
  result=$(./gran run smoke.gran)
  [ "$result" = 42 ]
  echo "$version passed reference and native smoke checks"
done
