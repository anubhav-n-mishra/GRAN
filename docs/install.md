# Install GRAN 0.1 beta

Choose one installation below. The [GitHub prerelease](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v0.1.0-beta.1) is for testing. It does not replace the Rust-based 0.4.1 preview or promise 1.0 compatibility. If you already use a command named `gran`, check its location with `Get-Command gran` in PowerShell or `command -v gran` on Unix before installing.

## Terminal install on Windows, macOS or Linux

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
