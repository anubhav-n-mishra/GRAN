#!/bin/sh
# Per-user native installer for Linux and macOS x64/ARM64. No sudo or package-manager changes.
set -eu
umask 077
die() { printf '%s\n' "$*" >&2; exit 1; }
prefix=$HOME/.local/share/gran
profile=$HOME/.profile
case "${SHELL:-}" in
    */bash) profile=$HOME/.bashrc ;;
    */zsh) profile=$HOME/.zshrc ;;
esac
archive= sha= uninstall=no
while [ "$#" -gt 0 ]; do
    case "$1" in
        --prefix) prefix=$2; shift ;;
        --profile) profile=$2; shift ;;
        --archive) archive=$2; shift ;;
        --sha256) sha=$2; shift ;;
        --uninstall) uninstall=yes ;;
        *) die "Unknown option $1" ;;
    esac
    shift
done
case "$(uname -sm)" in
    "Linux x86_64") platform=linux-x64 ;;
    "Linux aarch64"|"Linux arm64") platform=linux-arm64 ;;
    "Darwin x86_64") platform=macos-x64 ;;
    "Darwin arm64") platform=macos-arm64 ;;
    *) die "Unsupported architecture: $(uname -sm)" ;;
esac
case "$prefix" in /*) ;; *) die 'Use an absolute installation prefix.' ;; esac
case "$prefix" in /|*:*|*"'"*|*'
'*) die 'Invalid prefix. Avoid colons, single quotes and line breaks.' ;; esac
active=$prefix/current
bin=$active/kit
marker=$active/.gran-install
line="case \":\$PATH:\" in *':$bin:'*) ;; *) export PATH='$bin':\"\$PATH\" ;; esac # GRAN managed PATH"
# Remember whether the last existing line needed a separator. Keep this
# distinction across upgrades and preserve later edits to the profile.
joined="$line (added newline)"
has_path_line() {
    grep -Fqx -e "$line" -e "$joined" "$profile"
}
append_path_line() {
    if [ -s "$profile" ] && [ -n "$(tail -c 1 "$profile")" ]; then
        printf '\n%s\n' "$joined" >> "$profile"
    else
        printf '%s\n' "$line" >> "$profile"
    fi
}
if [ -L "$active" ] || [ -e "$active" ]; then
    [ ! -L "$active" ] && [ -f "$marker" ] && grep -Eq '^[0-9a-f]{64}$' "$marker" ||
        die "Refusing to replace an unmanaged installation at $active"
fi
if [ "$uninstall" = yes ]; then
    [ -f "$marker" ] || exit 0
    if [ -f "$profile" ] && has_path_line; then
        tmp=$(mktemp)
        trap 'rm -f "$tmp"' EXIT
        grep -Fvx -e "$line" -e "$joined" "$profile" > "$tmp" || [ "$?" = 1 ]
        if [ -s "$tmp" ] && [ "$(tail -n 1 "$profile")" = "$joined" ]; then
            head -c "$(( $(wc -c < "$tmp") - 1 ))" "$tmp" > "$profile"
        else
            cat "$tmp" > "$profile"
        fi
    fi
    removed=$(mktemp -d "$prefix/removed-XXXXXXXX")
    mv "$active" "$removed/kit-files"
    echo "Removed GRAN from $profile. Files retained at $removed"
    exit 0
fi
if [ -n "$archive" ]; then
    [ "${#sha}" = 64 ] && printf '%s\n' "$sha" | grep -Eq '^[0-9a-f]{64}$' ||
        die 'Local archives require --sha256 with a trusted lowercase SHA-256 digest.'
else
    [ "$platform" = linux-x64 ] || die "Use the matching offline installer and GRAN-$platform.tar.gz"
    [ -z "$sha" ] || die '--sha256 is only for a local --archive.'
    sha=fbe1b930f652bd7b9677379794df4d8e6cbf4be1a38689a11d5c188658f3d3f1
fi
mkdir -p "$prefix"
work=$(mktemp -d "$prefix/stage-XXXXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
if [ -n "$archive" ]; then
    cp "$archive" "$work/gran.tar.gz"
else
    url=https://github.com/anubhav-n-mishra/GRAN/releases/download/v0.1.0-beta.1/GRAN-linux-x64.tar.gz
    curl -q -fsSL --proto '=https' --proto-redir '=https' --max-time 120 -o "$work/gran.tar.gz" "$url"
fi
if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$work/gran.tar.gz")
else
    actual=$(shasum -a 256 "$work/gran.tar.gz")
fi
[ "${actual%% *}" = "$sha" ] || die 'GRAN archive checksum mismatch.'
tar -xzf "$work/gran.tar.gz" -C "$work"
stage=$work/GRAN-$platform
[ -d "$stage/kit" ] || die "Expected GRAN-$platform/kit"
exe=$stage/kit/gran
if [ -n "${GRAN_HOME:-}" ]; then echo 'Clear GRAN_HOME before using the installed runtime.' >&2; fi
unset GRAN_HOME
banner=$("$exe" --version)
case "$banner" in 'GRAN self-hosted '*) ;; *) die 'Invalid compiler.' ;; esac
case "$banner" in
    *"(native host)") command -v "${CC:-cc}" >/dev/null 2>&1 || die 'Install a C11 compiler first (Xcode Command Line Tools on macOS).' ;;
esac
echo 'print(strings::upper("gran"));' > "$work/probe.gran"
"$exe" build "$work/probe.gran" -o "$work/probe"
[ "$("$work/probe")" = GRAN ] || die 'Standalone app smoke test failed.'
printf '%s\n' "$sha" > "$stage/.gran-install"
# Preflight the profile before moving a working compiler.
[ ! -e "$profile" ] || [ -f "$profile" ] || die "Invalid profile $profile"
: >> "$profile"
backup=
if [ -f "$marker" ]; then
    backup=$(mktemp -d "$prefix/previous-XXXXXXXX")
    mv "$active" "$backup/kit-files"
fi
if ! mv "$stage" "$active"; then
    if [ -n "$backup" ]; then mv "$backup/kit-files" "$active"; fi
    die 'Cannot activate GRAN.'
fi
if ! has_path_line && ! append_path_line; then
    mv "$active" "$stage"
    if [ -n "$backup" ]; then mv "$backup/kit-files" "$active"; fi
    die 'Cannot update shell profile.'
fi
echo "Installed $banner at $bin"
if [ -n "$backup" ]; then echo "Previous kit retained at $backup"; fi
echo "Open a new shell or run: export PATH='$bin':\"\$PATH\""
