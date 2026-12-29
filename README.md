<p align="center"><img src="assets/gran-wordmark.png" width="320" alt="GRAN"></p>

# GRAN

A statically typed language for native applications, services and the browser. GRAN’s compiler is written in GRAN. Its freestanding backend writes x64 and ARM64 executables directly, including the runtime your program uses.

[![Compiler, installer and editor checks](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml)
[![Apache 2.0](https://img.shields.io/badge/license-Apache_2.0-cc4b13)](LICENSE)

**[Download 1.0.0.0-testing](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v1.0.0.0-testing)** · [Syntax](LANGUAGE_SYNTAX.md) · [First application](docs/first-app.md) · [Documentation](docs/README.md) · [Evolution](docs/EVOLUTION.md)

[Explore GRAN](https://gran.amvelt.com) | [GRAN home](https://gran.kuroex.in) | [Language documentation](https://doc-gran.kuroex.in) | [VS Code extension](https://marketplace.visualstudio.com/items?itemName=anubhav-n-mishra.gran-language)

> [!WARNING]
> GRAN is still in development. This testing prerelease can produce incorrect results, compiler errors or unexpected crashes. Keep backups and use disposable test data. Please [open an issue](https://github.com/anubhav-n-mishra/GRAN/issues/new/choose) with a small example, expected and actual behavior, OS and `gran --version`. Report security problems [privately](SECURITY.md).

## Install GRAN

The [testing release](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v1.0.0.0-testing) includes native installers for all six desktop targets. The compiler builds applications and rebuilds itself without Node.js, Zig, Rust, a C compiler or an external linker.

**Windows setup wizard** · [x64 EXE](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-windows-x64.exe) · [ARM64 EXE](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-windows-arm64.exe) · [Installation and removal](docs/install.md#windows-setup-wizard)

Double-click the unsigned testing installer to add GRAN to your user PATH. Remove GRAN Language from Windows Settings. The ZIP alternatives below use scripts.

| System | Intel or AMD x64 | ARM64 |
| --- | --- | --- |
| Windows | [Download x64](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-windows-x64.zip) | [Download ARM64](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-windows-arm64.zip) |
| macOS | [Download Intel](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-macos-x64.zip) | [Download Apple Silicon](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-macos-arm64.zip) |
| Linux | [Download x64](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-linux-x64.zip) | [Download ARM64](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-Setup-linux-arm64.zip) |

**Before installing**, compare the ZIP with [SHA256SUMS](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/SHA256SUMS). These testing packages have no publisher signature or Apple notarization. A [Windows Defender investigation](docs/windows-investigation.md) involving an earlier generated program remains open. Keep protections enabled and stop if blocked.

Extract the outer ZIP once. Keep the installer and inner archive together. From that folder, run `.\Install-GRAN.ps1` in PowerShell or `sh install-gran.sh` in a macOS or Linux terminal. You can also [install from a terminal](docs/install.md#native-terminal-install) with automatic CPU detection.

The native kits were added to the existing release from [commit b645681](https://github.com/anubhav-n-mishra/GRAN/commit/b645681c87e8bd0007fe35673eac12e101b51348). The [portable npm package](docs/install.md#terminal-install-on-windows-macos-or-linux) still uses Node.js 24 or later. GitHub’s automatic source archives reflect the original tag.

## Run your first program

Open a new terminal. The native compiler reports `1.0.0-testing.0 (freestanding)`.

~~~sh
gran --version
gran init hello
gran test hello
gran run hello
~~~

The starter prints `42`. The [installation guide](docs/install.md) covers checksums, PATH, upgrades and removal. Replace `hello/main.gran` with this program and run `gran run hello` again.

~~~gran
fn main() {
    let times = [42, 18, 27];
    let ordered = lists::sorted(times);
    let fastest = ordered[0];
    print(f"Fastest lap: {fastest} seconds");
}
~~~

<details><summary>Predict the result, then reveal how GRAN gets there</summary>

`lists::sorted` returns `[18, 27, 42]`. Index zero selects `18`, so the output is `Fastest lap: 18 seconds`. Try replacing `ordered[0]` with `times[0]`. It prints `42` because sorting leaves the original list unchanged.

</details>

![From GRAN source through checking to native or portable execution](assets/compiler.svg)

| Goal | Starting point |
| --- | --- |
| Build a standalone app | [First app](docs/first-app.md) · [Native target flags](docs/native-host.md#choose-a-target) |
| Build for the browser | [Browser example](examples/relay) · [Saving across tabs](docs/browser.md#saving-across-tabs) |
| Experiment with direct WebAssembly | [Build a solution and browser compiler from source](docs/wasm.md) |
| Explore a database and an API | [Orders and customers](examples/portable_orders.gran) · [GRAN SQL](docs/gran-sql.md) · [Native services](docs/native-services.md) |
| Build an interface | [Pressroom](examples/pressroom) · [Browser example](examples/relay) · [VS Code](editors/vscode/README.md) |

## How fast is GRAN?

We built the same three-mode CLI from [GRAN](benchmarks/native/app.gran), [Rust](benchmarks/native/app.rs) and [C++](benchmarks/native/app.cpp) on Windows 11 x64, Intel Core i7-11800H. Each cell shows **median milliseconds / median peak committed MiB**. Lower is better. The last row gives file size.

| Work | GRAN | Rust | C++ |
| --- | ---: | ---: | ---: |
| Build and link | 192.60 / 17.574 | 616.78 / 130.660 | 1060.89 / 89.086 |
| 10 million integer steps | 36.48 / 0.555 | 38.87 / 0.828 | 63.78 / 0.879 |
| Aggregate 500,000 rows | 17.95 / 4.625 | 13.98 / 4.766 | 14.31 / 4.918 |
| Sort 150,000 integers and checksum | 17.99 / 5.457 | 13.38 / 6.086 | 20.41 / 5.617 |
| Executable bytes | 102,400 | 885,248 | 1,079,808 |

GRAN used the least peak committed memory in these three runs and led on arithmetic. Rust finished the sales and sorting workloads fastest. GRAN validates text while the others read bytes. The sales and sorting gaps remain optimization targets.

<details><summary>What was measured, and how can I reproduce it?</summary>

The [harness](benchmarks/native/measure.py) rotates execution order, discards one warm-up and measures seven new processes per case. Every output must match an independent reference. Builds include linking. Runtime includes process startup, work and exit. Windows job peak commitment includes children after assignment and can miss very early allocations. It differs from resident RAM.

We used `gran build --standalone`, Rust 1.100.1 with `-C opt-level=3` and GCC 16.1 with `-O3`. Each standard library sort preserves the input. The [full report](benchmarks/native/README.md) includes exact flags, original recursive comparison and [raw samples](benchmarks/native/windows-x64-library.json). Measurements used the development compiler before the testing version bump. They describe this machine and these workloads.

~~~powershell
python benchmarks/native/measure.py target/freestanding/gran.exe --library-sort
~~~

</details>

[Download the offline benchmark explorer](https://github.com/anubhav-n-mishra/GRAN/releases/download/v1.0.0.0-testing/GRAN-benchmarks.html) to switch between workloads, compare time and memory, and inspect each sample.

<details><summary>Maintaining a project on the older Rust preview?</summary>

The Cargo-based 0.4.1 preview uses borrowed values in calls such as `lists::unique`. This example belongs to that compiler. See [preview syntax](LANGUAGE_SYNTAX.md#historical-rust-preview-syntax) and the [migration guide](docs/migration-1.md) before switching.

```gran
let parts = split("tea,coffee,tea", ",");
let unique = lists::unique(&parts);
print(join(&unique, " / "));
```

</details>

## Work on GRAN

Start with the [contributing guide](CONTRIBUTING.md). Read the [compiler internals](docs/internals/freestanding.md), [language contract](docs/specification/gran-1.md), [migration guide](docs/migration-1.md) and [open release checks](docs/stability.md). The [change log](CHANGELOG.md) covers individual changes. Earlier LLVM and Rust implementations are documented in the [evolution log](docs/EVOLUTION.md).

<img src="editors/vscode/icon.png" width="40" alt="GRAN lowercase g"> Created and maintained by **[Anubhav Mishra](https://github.com/anubhav-n-mishra)**. Contributions are welcome. [Apache 2.0](LICENSE) · [Notices](NOTICE) · [Original LLVM license](legacy/LICENSE)
