# Native desktop kits without Node.js

These are experimental builds from this checkout. The published testing prerelease has a different asset list. Use only trusted source and installers. Back up projects first. Native Windows distribution remains on hold pending [independent review](windows-investigation.md).

The [first six-platform installer run](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901) tested commit `b9fee86` on GitHub-hosted runners. Each job checked the runner architecture, installed and reinstalled the kit, rejected a bad digest, rebuilt the compiler, uninstalled the kit and ran the standalone app afterward.

| Platform | Native format | x64 | ARM64 |
| --- | --- | --- | --- |
| Linux | ELF | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160130) | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160112) |
| macOS | Mach-O | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160072) | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160061) |
| Windows | PE | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160114) | [Passed](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52093682901/job/161078160337) |

## Choose a backend

You can install, build, run, test and rebuild offline without installing Node, npm, Rust, Cargo, GCC, Xcode or MinGW separately. Choose the archive that matches the operating system and CPU.

| Target | How a build works |
| --- | --- |
| Windows and Linux x64 | The freestanding compiler writes machine code directly and embeds its compiler sources. It needs no C backend. |
| macOS x64 and ARM64, Windows ARM64, Linux ARM64 | The hosted compiler emits temporary C and invokes the pinned Zig 0.15.2 toolchain under `kit/backend`. Keep the kit together, including its license and library files. |

The hosted profile still depends on C internally. A missing backend requires reinstalling the kit. Setting `CC` does not override it. Compiled apps can run after the kit is removed. Optional features such as SQLite, HTTP via curl and Tk retain their own requirements. The native host does not provide the freestanding GRAN SQL or TLS runtime. The JavaScript debugger and explicit JS execution still require Node.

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

From a trusted checkout, the packaging tool uses Node 24 for the initial compiler bootstrap and archive generation. For hosted targets the packager downloads the official Zig distribution, checks the SHA-256 pin in `scripts/native-backend.mjs` before extraction and includes its license. To package offline set `GRAN_BACKEND_ARCHIVE` to the matching local archive. Digest verification still applies. The installer never fetches Zig. The tests isolate the compiler PATH and set `CC` to a nonexistent executable. On a matching host run the following in a clean output directory.

~~~sh
node scripts/native-kit.mjs
node tests/native-kit.mjs
~~~

For a hosted cross build, generate `driver.c` with `node selfhost/seed.cjs build --c selfhost/compiler.gran -o driver.c`. Compile it with `GRAN_NATIVE_HOST` defined for the selected target, then run `node scripts/native-kit.mjs macos-arm64 target/mac-kit /path/to/gran`, substituting the correct platform and file. The packager validates PE, ELF or Mach-O CPU headers. Header checks do not establish execution, signing or compatibility on a physical host. Run installation tests on each target before distribution.
