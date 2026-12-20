# GRAN verification record

## Stabilization checks on the 0.4.1 preview

Linux x86-64 under WSL, Rust 1.100.1, Node 26.15.1. A self-build matched 15 modules and ran three embedded tests. The stage-two compiler passed 52 repository tests for native and 52 for WASI, including [signed arithmetic and failed output handling](../tests/conformance.rs). The [performance table](../benchmarks/README.md) records both release workloads. The temporary Linux install switched from 46221ac to c4c2692 and back, matching binary contents and printing 42 on reference and native paths at each step.

Windows checks included formatting, Clippy, the GNU target build, the editor tests and a local Cargo package build. Application Control prevented direct compiler execution on this host. Repository integration tests run from the checkout, outside the compiler archive.

### Focused security and documentation review

- Reviewed the generated directory and file checks in [project output](../compiler/project.gran) and the private [scratch directory](../compiler/temp.gran). Existing redirected-directory tests and the new invalid-output checks passed. Work in private trusted directories. Checking a path cannot protect against all concurrent filesystem changes.
- Checked [workspace trust](../editors/vscode/extension.cjs), direct compiler process invocation and [WASI capabilities](../granlang/runner.mjs). A console program inherits the environment and current directory. The captured request mode supplies neither. Run builds without secrets. Cargo build scripts and macros run with the caller's permissions.
- Reviewed installation, current target boundaries and release instructions. The local link check complements executable documentation tests. The [trial](trial.md) still needs independent developers. This scoped review does not cover all dependencies, multi-tenant isolation or production deployment.

## 0.4.1

The [CI workflow](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml) runs the compiler suite on Windows, Linux and macOS with native and WASI application targets. The [original run](https://github.com/anubhav-n-mishra/GRAN/actions/runs/50454978918) caught an uncommented usage line in the inventory script and a greeting that differed from the expected text. The [corrected examples](https://github.com/anubhav-n-mishra/GRAN/actions/runs/50455719622) passed all six jobs.

The expanded suite runs the GRAN code blocks in the README, language reference and [algorithm guide](algorithms.md). Reproduce this part with `cargo test --release --locked --test native documentation_examples -- --nocapture`. The [algorithm tests](../tests/algorithms.gran) include exhaustive small sequences, noncommutative range queries, extreme edge costs and comparison against a separate shortest-path implementation.

The editor job runs the [grammar tests](../editors/vscode/test.cjs) and packages the VSIX. The tests check token scopes. The active VS Code theme determines the colors.

## 0.4.0 baseline

19 December 2026 · Alpine Linux 3.25.1 x86-64 under WSL 2 · Rust and Cargo 1.100.1 · Node 26.15.1 for WASI.

### What ran

| Check | Result |
| --- | --- |
| Bootstrap | GRAN built itself twice. All nine generated Rust modules matched and the stage-two compiler passed its embedded test. |
| Native Linux | Four compiler regression tests and thirteen end-to-end tests passed with the stage-two compiler selected for integration runs. |
| WebAssembly | The four front-end tests passed again and all thirteen end-to-end tests passed with the stage-two compiler targeting WASI. |
| GUI | The installed compiler ran both native and WASI desktop examples with a hidden X server. The real Tk controls handled a text edit, checkbox toggle and two clicks, including Unicode and percent-encoded text. |
| Windows | The Windows GNU compiler binary linked. Windows Application Control denied locally linked programs on the test PC. The PowerShell command therefore runs the native Linux installation in WSL. |
| Other targets | Release checks of the compiler and test sources passed for Windows x64 MSVC and GNU, Linux x64 and ARM64 GNU, and Apple Silicon. Cross-checks stop before linking. |
| Tooling | Cargo formatting and Clippy with warnings denied passed. PowerShell resolved `gran` on PATH, checked the web project, searched the API and passed arguments to a console program. |

[Front-end tests](../tests/frontend.rs) cover Unicode spans, malformed declarations, literal and macro preservation, nesting limits and 25,000 deterministic token sequences. [Integration tests](../tests/native.rs) exercise standalone scripts, original examples, contract failures, ownership and type errors, library rebuilds, concurrent checks, output symlink rejection on Unix, lockfiles, argument forwarding, directory enumeration, file operations, JSON diagnostics and benchmark output.

Loopback web tests check HTML, CSS, JSON, escaping, unsupported methods, malformed percent escapes, invalid UTF-8, duplicate fields, body limits and 24 independent requests issued by four workers. [Benchmarks](../benchmarks/README.md) record the separate performance run.

## Reproduce from the checkout

```sh
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo install --path . --locked
gran bootstrap
export GRAN_TEST_BIN="$PWD/target/selfhost/stage2/target/release/gran"
cargo test --locked --release
GRAN_TARGET=wasm cargo test --locked --release
```

The WASI suite requires the Rust `wasm32-wasip1` target and Node. On a Linux machine with Tk, Xvfb and xauth, run the widget test with `chmod +x tests/desktop-smoke.tcl` and `GRAN_WISH="$PWD/tests/desktop-smoke.tcl" xvfb-run -a gran run examples/desktop --release --locked`. Append `--wasm` for the second host. The [CI matrix](../.github/workflows/ci.yml) covers Windows, macOS and Linux. See [GitHub Actions](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml) for results by commit.

## Hardening and boundaries

- Generated crates forbid unsafe code. Release overflow checks and runtime contracts remain enabled. Input files have an 8 MiB limit, delimiters and expressions have depth limits, and each translation caps module depth at 64 and module count at 4,096.
- The driver locks application and local dependency outputs in sorted order through Cargo's build. Changed files use create-new temporary siblings and replacement. Generated directories and destination files reject direct symlinks. These are reliability safeguards for trusted projects. Build scripts and procedural macros still execute locally.
- HTTP bodies are limited to 64 KiB, request targets to 8 KiB and response bodies to 4 MiB. Form and query decoding rejects malformed encodings, duplicate fields and more than 256 keys. Native handlers use four workers by default. `GRAN_WORKERS` accepts 1 through 64. This bounds active handler concurrency, not all connections or memory. Handler panic recovery requires unwinding.
- The WASI web adapter creates a fresh instance per request with no preopened directory or application environment. It executes synchronously. The CLI exposes the working directory and environment to trusted code. Neither runtime should host untrusted submissions.
- Before public deployment, run the target OS suite, review dependencies and error handling, test recovery, and measure sustained load and memory use. Use appropriate TLS, request deadlines, rate limits, authentication and CSRF defenses. This preview has no independent audit, formal correctness proof or production reliability guarantee.
