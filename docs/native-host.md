# Native desktop kits without Node.js

The [testing release](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v1.0.0.0-testing) includes [offline installers](../README.md#install-gran) and [terminal installation scripts](install.md#native-terminal-install) for all six targets. These builds are experimental. Back up projects first. The [Windows Defender investigation](windows-investigation.md) remains open. Stop if your OS blocks installation.

## Choose a target

The same GRAN frontend and runtime sources build all six targets. Each installed compiler contains the sources needed for `gran rebuild`. Compilation, linking and rebuilding require no Zig, C toolchain, Node.js, assembler or external linker.

| System | Native executable | Intel or AMD x64 | ARM64 |
| --- | --- | --- | --- |
| Windows | PE32+ | `--windows-x64` | `--windows-arm64` |
| Linux | ELF64 | `--linux-x64` | `--linux-arm64` |
| macOS | Mach-O | `--macos-x64` | `--macos-arm64` |

The default is the host target. For example, build a Linux ARM64 application from any desktop kit with `gran build --linux-arm64 hello -o hello-linux-arm64`. Copy the resulting executable to a matching host for execution. Preserve execute permissions when transferring files.

**Runtime requirements.** Windows programs use OS DLLs. Linux core programs issue syscalls directly. macOS uses dyld and the operating system’s libSystem APIs. SQLite programs still use the platform SQLite library. Linux online operations can use a system DNS resolver in a separate helper. Choose `--standalone` for programs that should exclude the SQLite and online fetch providers. The JavaScript debugger and explicit JS execution remain separate hosted tools.

## Install, test and remove

Keep the matching installer and archive in a single folder. Verify their origin and compare their SHA-256 digests with a trusted record. The paired script also verifies the pinned archive digest. These local packages have no publisher signature or Apple notarization. GRAN writes ad hoc integrity signatures for Mach-O executables. If the OS blocks the build, stop and report it.

On Linux and macOS run `sh install-gran.sh` beside `GRAN-OS-ARCH.tar.gz`. The script tests a compiled program before activation. Open a fresh terminal or use the printed PATH command. To uninstall, run `sh install-gran.sh --uninstall`. Use `--prefix` and `--profile` for isolated testing.

For controlled Windows testing, the equivalent offline pair is `Install-GRAN.ps1` and `GRAN-windows-ARCH.zip`. Run `.\Install-GRAN.ps1` in PowerShell only if permitted by local policy. Remove with `.\Install-GRAN.ps1 -Uninstall`. The raw repository scripts default to older x64 downloads. Use the generated pair for this profile.

~~~sh
gran --version
gran init hello
gran test hello
gran run hello
gran build hello -o demo
~~~

All six kits print `(freestanding)`. The starter prints `42`. On Windows choose `demo.exe`. Build outputs must be new files. Upgrade by running a new verified pair against the same prefix. Reinstall the old pair for rollback. Previous and removed files stay under the installation root. Clear an old `GRAN_HOME` override if the wrong library is selected.

## Maintain the kits

From a trusted checkout, use Node 24 to run the checked-in JavaScript bootstrap seed and package a clean output directory. The seed executes GRAN's code generator. No compiler download occurs. Run on each target to verify actual execution.

~~~sh
node scripts/native-kit.mjs
node tests/native-kit.mjs
~~~

To cross-package, run `node scripts/native-kit.mjs macos-arm64 target/mac-kit`. To package an already built trusted compiler, append its path as a third argument. The packager verifies CPU and executable headers. Run `node tests/native-kit.mjs target/mac-kit` on an Apple Silicon Mac for installation and execution tests. See the [verification record](verification.md#native-desktop-installer-checks) for coverage and [compiler internals](internals/freestanding.md) for the calling conventions.
