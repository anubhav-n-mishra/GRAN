# Native desktop kits without Node.js

These are experimental builds from this checkout. The published testing prerelease has a different asset list. Use only trusted source and installers. Back up projects first. Native Windows distribution remains on hold pending [independent review](windows-investigation.md).

The [first six-platform installer run](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901) tested commit `b9fee86` on GitHub-hosted runners. Each job checked the runner architecture, installed and reinstalled the kit, rejected a bad digest, rebuilt the compiler, uninstalled the kit and ran the standalone app afterward.

| Platform | Native format | x64 | ARM64 |
| --- | --- | --- | --- |
| Linux | ELF | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160130) | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160112) |
| macOS | Mach-O | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160072) | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160061) |
| Windows | PE | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160114) | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160337) |

## Choose a backend

The freestanding x64 profile writes executables directly. The **native host** profile compiles the GRAN compiler to a native binary using its C11 backend. It emits C into a temporary directory and invokes the target machine's C compiler for `build`, `run`, `test` and `rebuild`. No Node, npm, Rust or Cargo installation is needed for those commands. Keep the kit together because compiler resources live beside the executable. Compiled apps do not need the kit. System libraries and optional features such as SQLite, HTTP via curl and Tk retain their own requirements. The native host does not provide the freestanding GRAN SQL or TLS runtime. The JavaScript debugger and explicit JS execution still require Node.

Install a C11 toolchain first. Use Xcode Command Line Tools on macOS (`xcode-select --install`), a distribution C compiler and development headers on Linux, or a GNU-compatible MinGW toolchain on Windows. Use an architecture-matching toolchain and set `CC` to its executable if necessary. On Windows ARM64 use a native ARM64 LLVM-MinGW toolchain with `CC=clang`. Avoid mixing Rosetta and native ARM tools. Source builds and installs do not change OS security policy.

## Install, test and remove

Keep the matching installer and archive in a single folder. Verify their origin and compare their SHA-256 digests with a trusted record. The paired script also verifies the pinned archive digest. These local packages are unsigned and have no Apple notarization or Windows publisher certificate. If the OS blocks the build, stop and report it.

On Linux and macOS run `sh install-gran.sh` beside `GRAN-OS-ARCH.tar.gz`. The script tests a compiled program before activation. Open a fresh terminal or use the printed PATH command. To uninstall, run `sh install-gran.sh --uninstall`. Use `--prefix` and `--profile` for isolated testing.

For controlled Windows testing, the equivalent offline pair is `Install-GRAN.ps1` and `GRAN-windows-ARCH.zip`. Run `.\Install-GRAN.ps1` in PowerShell only if permitted by local policy. Remove with `.\Install-GRAN.ps1 -Uninstall`. The raw repository scripts default to older x64 downloads. Use the generated pair for this profile.

~~~sh
gran --version
gran init hello
gran test hello
gran run hello
gran build hello -o demo
~~~

The C-backed kits print `(native host)`. The freestanding x64 kits print `(freestanding)`. Both starters print `42`. On Windows choose `demo.exe`. Build outputs must be new files. Upgrade by running a new verified pair against the same prefix. Reinstall the old pair for rollback. Previous and removed files stay under the installation root. Clear an old `GRAN_HOME` override if the wrong library is selected.

## Maintain the kits

From a trusted checkout, the packaging tool uses Node 24 for the initial compiler bootstrap and archive generation. The target machine uses the native kit. On a matching host run the following in a clean output directory.

~~~sh
node scripts/native-kit.mjs
node tests/native-kit.mjs
~~~

For a cross build, generate `driver.c` with `node selfhost/seed.cjs build --c selfhost/compiler.gran -o driver.c`. Compile it with `GRAN_NATIVE_HOST` defined for the selected target, then run `node scripts/native-kit.mjs macos-arm64 target/mac-kit /path/to/gran`, substituting the correct platform and file. The packager validates PE, ELF or Mach-O CPU headers. Header checks do not establish execution, signing or compatibility on a physical host. Run installation tests on each target before distribution.
