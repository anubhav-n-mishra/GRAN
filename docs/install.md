# Install GRAN for testing

**GRAN 1.0.0.0-testing is in development.** Expect bugs, unexpected errors and changes between builds. Use test projects and back up your data. [Report a problem](https://github.com/anubhav-n-mishra/GRAN/issues/new/choose) or [report a security issue privately](../SECURITY.md).

The [testing release](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v1.0.0.0-testing) includes [six offline setup ZIPs](../README.md#install-gran), two native terminal installers and the original portable npm package. Only the portable package requires Node.js.

## Windows setup wizard

Choose `GRAN-Setup-windows-x64.exe` for Intel or AMD Windows PCs or `GRAN-Setup-windows-arm64.exe` for Windows on Arm. The testing release offers unsigned EXEs alongside the ZIPs. Verify the SHA-256 digest against a trusted copy of `SHA256SUMS`. Keep Windows protections enabled.

Double-click the EXE and choose Install. Setup installs offline for your account under `%LOCALAPPDATA%\Programs\GRAN Language` by default and adds its `bin` directory to your user PATH. Restart terminals and VS Code, then run `gran --version` and `where.exe gran`. Older ZIP installations remain separate. Use their original uninstall instructions if you want to remove them.

To remove the wizard installation, open **Settings → Apps → Installed apps → GRAN Language → Uninstall**. Windows uses the installed uninstaller. You can discard the downloaded EXE. Setup removes the PATH entry it added. Keep your projects outside the installation directory.

Maintainers can build both packages from a clean `target/setup` directory on Windows with Node.js and Inno Setup 7.1.1. From the repository root run `.\scripts\windows-setup.ps1 -Iscc "C:\path\to\ISCC.exe"` followed by `.\tests\windows-setup.ps1` on x64. The test uses a separate Settings entry and a disposable registry key for PATH. Distribute only the two GRAN setup executables and checksums from `target/setup`. Never distribute Smoke.exe.

## Native terminal install

Use a fresh directory. These testing packages lack publisher signatures and Apple notarization. The [Windows Defender investigation](windows-investigation.md) remains open. Keep protections enabled and stop if blocked.

**Windows PowerShell**

~~~powershell
Invoke-WebRequest -UseBasicParsing 'https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/Install-GRAN.ps1' -OutFile Install-GRAN.ps1
Get-FileHash .\Install-GRAN.ps1 -Algorithm SHA256
~~~

Compare the digest with [SHA256SUMS](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/SHA256SUMS). If it matches, run `.\Install-GRAN.ps1`. Remove with `.\Install-GRAN.ps1 -Uninstall`.

**macOS or Linux**

~~~sh
curl -fLO https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/install-gran.sh
if command -v sha256sum >/dev/null; then sha256sum install-gran.sh; else shasum -a 256 install-gran.sh; fi
~~~

Compare the digest with [SHA256SUMS](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/SHA256SUMS). If it matches, run `sh install-gran.sh`. Remove with `sh install-gran.sh --uninstall`.

Both scripts detect your CPU and verify the matching archive, then build and run a sample before updating your user PATH. On Apple Silicon use a native terminal for ARM64. Open a new terminal and run `gran --version`. Expect `GRAN self-hosted 1.0.0-testing.0 (freestanding)`. For upgrades and rollback, see the [desktop guide](native-host.md#install-test-and-remove).

## Terminal install on Windows, macOS or Linux

**Portable npm option.** Install [Node.js 24 or later with npm](https://nodejs.org/). Check `node --version` and `npm --version`. If you already have a `gran` command, check `Get-Command gran -All` in PowerShell or `command -v gran` on Unix. Choose one installation for your PATH.

~~~sh
npm install --global --ignore-scripts https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/gran-1.0.0-testing.0.tgz
gran --version
gran init my-app
gran test my-app
gran run my-app
~~~

The command shim lives in the global npm prefix on Windows or its `bin` directory on Unix. If your shell cannot find it, check `npm prefix -g` and your user PATH, then reopen the terminal. Expect `GRAN self-hosted 1.0.0-testing.0` and `42`. The GitHub tag uses four numbers. The package and CLI use three version components and a prerelease suffix to comply with npm version rules. The portable compiler runs on Node and supports projects and browser output. Native x64 features have separate requirements.

For an offline installation, download [the package](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/gran-1.0.0-testing.0.tgz) and `SHA256SUMS` from the [release](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v1.0.0.0-testing). Compare the file digest using `Get-FileHash` on Windows, `shasum -a 256` on macOS or `sha256sum` on Linux. Then run `npm install --global --offline --ignore-scripts ./gran-1.0.0-testing.0.tgz`. Checksums detect corruption. These testing assets are unsigned.

To upgrade, repeat the installation with the new archive. Remove with `npm uninstall --global @anubhav-n-mishra/gran`. To roll back, reinstall your saved verified archive and restore the matching project and lock file.

## Run a freestanding development build

The public beta.1 and the freestanding development build are different downloads. The testing release includes freestanding kits for Windows, Linux and macOS on x64 and ARM64. To try the local build without changing PATH, run the trusted `gran.exe` or `gran` directly. On Linux, restore execute permission with `chmod +x ./gran` if necessary. Run `./gran --version` or `.\gran.exe --version` and check for `(freestanding)` or `(standalone)`. The [standalone kit](freestanding.md#build-the-standalone-kit) includes GRAN SQL and supports offline package imports. It supports local HTTPS listeners and excludes SQLite, outbound DNS and outbound HTTPS.

To install a locally prepared offline pair, keep the installer beside its matching archive in a trusted directory. Run the command for your system from that directory. These scripts change the current user's PATH or shell startup file. They use the same installation root as the online installer. To keep the beta alongside this build, choose a different prefix and check which command your shell resolves.

~~~powershell
.\Install-GRAN.ps1
Get-Command gran -All
gran --version
~~~

~~~sh
sh ./install-gran.sh
export PATH="$HOME/.local/share/gran/current/kit:$PATH"
gran --version
~~~

Use `.\Install-GRAN.ps1 -Uninstall` or `sh ./install-gran.sh --uninstall` for these pairs. Supply the same custom prefix and profile if you set them. The Linux installer marks its PATH line and preserves an existing final line without a newline. Uninstall removes the managed line and preserves entries added later. Keep your projects outside the installation tree. Follow the [freestanding guide](freestanding.md) for rebuilding the compiler, Pricebook and Pressroom.

### Prepare a local offline pair

Maintainers can build these pairs from a trusted checkout using Node 24+. Use fresh output directories. The helper hashes a local archive and writes a copy of the installer with the filename and digest pinned. It does not sign or authenticate the archive. Verify the origin of the checkout and producer separately. Keep the generated script and its archive together.

~~~powershell
node scripts/freestanding.mjs target/GRAN-windows-x64/kit
node tests/install.mjs target/GRAN-windows-x64/kit
Compress-Archive -LiteralPath target/GRAN-windows-x64 -DestinationPath target/GRAN-windows-x64.zip
node scripts/offline-installer.mjs target/GRAN-windows-x64.zip
~~~

~~~sh
node scripts/freestanding.mjs target/GRAN-linux-x64/kit
node tests/install.mjs target/GRAN-linux-x64/kit
tar -C target -czf target/GRAN-linux-x64.tar.gz GRAN-linux-x64
node scripts/offline-installer.mjs target/GRAN-linux-x64.tar.gz
~~~

[Native HTTPS](native-services.md#serve-https-on-loopback) automatically uses software AES-GCM on x64 if AES-NI or PCLMULQDQ is absent. The full Windows client uses Winsock and system roots. See [trust and optional CRLs](native-services.md#certificate-validation) and the [Windows release hold](windows-investigation.md). The full Linux client uses the system resolver and a CA bundle. Install `ca-certificates` through your distribution for public trust. A listener needs a certificate and private key. Both profiles include it. No Mbed libraries are required.

For the standalone kit add `--standalone` immediately after `scripts/freestanding.mjs` in the build command. Use a separate output directory for each profile. The output scripts are `target/Install-GRAN.ps1` and `target/install-gran.sh` respectively. A previously built compatible compiler can be supplied as a second argument after the output directory in the `freestanding.mjs` command. The packaging harness uses Node. The installed compiler and the offline installer do not need Node.

## Per-user native installers

The following online defaults are for historical beta.1 only. Use the testing instructions above for the new release.

The installers in this checkout default to the published **0.1.0-beta.1** archives for Windows and Linux x64. They download the compiler, standard library and prepared runtime together. No separate GCC, Cargo or Node installation is needed to build native programs. The archive digest is pinned in each script. Use a trusted copy of the installer. These beta artifacts are unsigned.

**Windows x64** — run from a trusted checkout in PowerShell.

~~~powershell
.\scripts\install.ps1
Get-Command gran
gran --version
~~~

The script installs to `%LOCALAPPDATA%\Programs\GRAN\current\kit`, updates the current process and user PATH, and notifies Windows. Restart existing terminals to pick up the change. A system-wide compiler or a shell alias can still win command resolution. Check `Get-Command gran -All` if the version differs. Use `-Prefix 'D:\My tools\GRAN'` to choose a different installation root.

**Linux x86-64** — use a POSIX shell with curl, tar, gzip and sha256sum.

~~~sh
sh scripts/install.sh
export PATH="$HOME/.local/share/gran/current/kit:$PATH"
command -v gran
gran --version
~~~

The script updates `~/.bashrc` for Bash, `~/.zshrc` for Zsh or `~/.profile` otherwise. Use `--profile /absolute/path` to select a different compatible shell startup file, and `--prefix /absolute/path` to change the root. Start a new shell or use the printed export command. Remove any stale `GRAN_HOME` setting before compiling.

Both installers verify the archive before extraction, build a small app that uses the standard library and run it before activating the kit. Upgrading keeps the previous directory under the installation root. Keep projects outside that root.

### Local development builds and removal

The **1.0.0-testing.0** project commands and `--embed` are available in builds from this checkout. The published beta.1 native compiler only supports file-based commands. For the newer build, use a local archive and its independently obtained SHA-256. The archive should contain `GRAN-windows-x64/kit/gran.exe` or `GRAN-linux-x64/kit/gran` with the complete matching kit. Local installation performs no network transfer.

~~~powershell
.\scripts\install.ps1 -Archive .\GRAN-windows-x64.zip -Sha256 $trustedHash
~~~

~~~sh
sh scripts/install.sh --archive ./GRAN-linux-x64.tar.gz --sha256 "$trusted_hash"
~~~

For a hosted development kit follow the [native project and standalone app guide](independent.md#build-a-standalone-project). To remove the active compiler and its PATH entry, run `.\scripts\install.ps1 -Uninstall` or `sh scripts/install.sh --uninstall` with the same prefix and profile options. Open a new terminal. The installer retains removed files in a `removed-*` directory. After checking for local edits, you can delete that backup and any `previous-*` directories. To roll back, reinstall the previous trusted archive with its original digest.


## Historical beta.1 terminal install

Install [Node.js](https://nodejs.org/) 24 or later with npm. From a terminal run the following commands. The package comes from GitHub. It has no install scripts or npm dependencies.

~~~sh
npm install --global --ignore-scripts https://github.com/anubhav-n-mishra/GRAN/releases/download/v0.1.0-beta.1/gran-0.1.0-beta.1.tgz
gran --version
gran init my-app
gran test my-app
gran run my-app
~~~

Expect `GRAN self-hosted 0.1.0-beta.1`, a passing test and `42`. Choose an unused folder for `my-app`. Edit `my-app/main.gran` and rerun it. You can also save `print("Hello, World!");` in `hello.gran` and run `gran run hello.gran`.

This installation uses the portable Node driver. It supports project commands, running code, JavaScript output and browser builds. Its optional `build --native` path requires a C toolchain. To compile native programs without a C toolchain, choose a native download below.

If PowerShell blocks npm's script shim, use `npm.cmd` and `gran.cmd`. If the command is missing, check `npm prefix -g`. Add that folder on Windows or its `bin` subdirectory on Unix to your user PATH, then reopen your terminal. Use a writable user prefix if the default needs administrator access.

Uninstall the terminal package with `npm uninstall --global @anubhav-n-mishra/gran`. Your project directories are independent of the compiler.

## Standalone Windows or Linux x64

Download the matching archive and [SHA256SUMS](https://github.com/anubhav-n-mishra/GRAN/releases/download/v0.1.0-beta.1/SHA256SUMS). These beta builds are unsigned. Compare the SHA-256 before extraction and use a trusted download source. Checksums from the same release detect file changes but cannot establish publisher identity.

- [Windows x64 ZIP](https://github.com/anubhav-n-mishra/GRAN/releases/download/v0.1.0-beta.1/GRAN-windows-x64.zip) — use `Get-FileHash .\GRAN-windows-x64.zip` in PowerShell, then extract the ZIP.
- [Linux x64 tarball](https://github.com/anubhav-n-mishra/GRAN/releases/download/v0.1.0-beta.1/GRAN-linux-x64.tar.gz) — use `sha256sum GRAN-linux-x64.tar.gz`, then `tar -xzf GRAN-linux-x64.tar.gz`.

Open the extracted directory containing the executable. Keep the entire kit together. From that directory on Windows run the following.

~~~powershell
.\gran.exe --version
.\gran.exe run examples\hello_world.gran
.\gran.exe build examples\hello_world.gran -o hello.exe
.\hello.exe
~~~

On Linux use these commands.

~~~sh
./gran --version
./gran run examples/hello_world.gran
./gran build examples/hello_world.gran -o hello
./hello
~~~

These compilers support file-based check, build and run without Node, Cargo or GCC. Add the directory containing the executable to your user PATH for access from other folders. Project management and debugging use the separate Node launcher. For removal, delete the PATH entry and the extracted kit after saving any work kept inside. Use a fresh directory for each upgrade.

## From source

With Git and Node installed, try the same beta without a global install.

~~~sh
git clone --depth 1 --branch v0.1.0-beta.1 https://github.com/anubhav-n-mishra/GRAN.git
cd GRAN
node selfhost/cli.cjs run examples/hello_world.gran
~~~

See [native builds](independent.md) for bootstrap instructions and limits, and [portable development](portable-development.md) for examples. Report problems through [GitHub Issues](https://github.com/anubhav-n-mishra/GRAN/issues) with the command, platform and version. Use the [private reporting procedure](../SECURITY.md) for security concerns.
