# GRAN verification record

## Local 1.0 readiness review

The review started from the tree merged as `7c5b292`. Results here include local runtime, package and verification changes. The previous commit's CI result does not cover those changes. The [release decision](stability.md) remains open.

| Area | Evidence and scope |
| --- | --- |
| Compiler | Windows x64 with MSYS2 GCC 16.1.0 and Linux x64 under Alpine WSL with GCC 15.2.0 each generated three identical compiler generations from a fixed runtime. Cross-compiling with the matching runtime reproduced both binaries. The Linux assembly comparison passed. |
| Input handling | Invalid UTF-8 in comments was accepted by the native reader and replaced in project entry files. The new tests reject malformed sequences and accept a valid scalar split across the read buffer. A detached direct compiler now fails without a kit or explicit home. |
| Services and tools | Direct, C and Node regression suites covered standard library operations, HTTP, SQLite, streaming, tasks, WebSockets and the local Redis protocol fixture. Linux passed memory thresholds and sanitizer runs. Windows passed package pins, linked-cache rejection, TLS gateway, language service and editor tests. |
| Applications | Chrome exercised Pressroom, Daymark, JSON and CSV, Relay and the live dashboard. The portable Tk notes test passed on the WSL display. Five example outputs matched the Rust reference on each host using the migration comparison. |
| Preview | The unmodified preview on Alpine passed three bootstrap tests and 53 tests per target for native and WASI. The locked package built. The previous, candidate and restored preview passed reference and native smoke checks. Rust formatting and Clippy passed on Windows. |
| Distribution | The verifier checks the file set and hashes before running kit code. Negative tests cover stale source and runtime combinations, changed bytes, omissions, extra files and Linux symlinks. Temporary test keys exercised valid signatures, modified archives, missing signatures and incorrect keys. |

### Performance findings

The [preview workload](../benchmarks/README.md) had variable timings on the shared WSL machine. Three repeat runs gave loop medians of 11.915–18.103 ms native and 11.001–13.800 ms WASI. Rebuilding the historical `c4c2692` baseline and the reviewed preview on the same host produced byte-identical workload executables for each target. The timing spread alone does not establish a change in generated code performance. Repeat on an idle release host before setting budgets.

For the direct compiler, alternate the old and new kit order, time building each kit's compiler source with its own executable, discard the first build per kit and compare every output to its compiler. Five timed Linux runs gave a 692 ms median for the merged kit and 695 ms for the local build. Four batches on Windows gave medians of 605–778 ms and 615–754 ms respectively. This is a local startup and build measurement. It does not measure application throughput.

### Remaining release evidence

Obtain independent developer trials, runtime and dependency review, approval of the supported semantics and targets, and hosted checks on the exact proposed revision. Inspect linked library inputs and notices on each distribution host. The build records list selected inputs and cannot substitute for that review. Establish publisher key ownership and authenticate the final archives separately. The tests above used unsigned local builds.

## Phase 16 local async checks

The [async suite](../tests/async.cjs) passed on Windows with MinGW-w64 and Linux x86-64 under WSL for native and Node builds. The [guide](portable-async.md) lists commands and runtime dependencies.

- Typed tasks preserve record fields and lists across suspension, support repeated awaits and propagate Result errors. Tests cover short-circuit evaluation, generic tasks, 1200 sequential joins, invalid await operands and browser diagnostics.
- A loopback download delivers one byte, then waits for two concurrent requests before releasing another 1048589 bytes. The suite checks bounded reads, EOF, cancellation, wrong schemes and HTTP errors.
- The dashboard streams five events while serving a WebSocket and a health endpoint. Tests exercise the handshake, a UTF-8 scalar split across fragments, interleaved ping/pong, text up to 64 KiB, binary rejection and normal close. Chrome and Edge exercised both dashboard builds.
- Linux passed forced garbage collection with AddressSanitizer and UndefinedBehaviorSanitizer, plus the memory budget checks. Both platforms passed compiler bootstrap, portable, standard library and Phase 15 service tests. The preview passed 52 native and 52 WASI tests on Linux. Browser regressions, Rust formatting, Clippy and the editor suite also passed.

## Phase 15 local service checks

Windows with MinGW-w64 and Linux x86-64 under WSL passed the compiler bootstrap, portable tests, standard library and [service suite](../tests/services.cjs). See the [service guide](portable-services.md) for prerequisites and commands. The new suite runs JavaScript and native programs with ephemeral loopback ports and temporary files.

- The HTTP peer waits for both requests before replying to either. Tests cover polling, timeouts, cancellation, consumed IDs, invalid schemes, a partial connection alongside eight health requests and rejection of malformed framing and NUL.
- The task example validates inputs, persists an apostrophe and Unicode through a process restart, updates and deletes a row, and appends to a log. In-memory SQLite tests cover commit, rollback, constraint errors, exact 64-bit integers, nulls, parameter counts, duplicate columns, blobs and closed connections.
- File tests copy 1 MiB plus 17 bytes in 32 KiB chunks, compare every byte and check line boundaries, CRLF, invalid sizes, invalid bytes and stale handles. Both compiler drivers reject the new modules on the web target.
- Linux passed the memory budget checks and sanitizer suite. The service suite also passed with AddressSanitizer, UndefinedBehaviorSanitizer and forced garbage collection in generated native programs. The preview passed 52 native and 52 WASI tests. Chrome and Edge passed Relay, Daymark, the JSON/CSV page and Pressroom. Windows passed Rust formatting, Clippy and editor tests.

## Phase 14 local library checks

The [portable library suite](../tests/standard.cjs) builds the same [GRAN application](../tests/standard.gran) with both compiler drivers. Generated C and JS matched between drivers on each host. Windows with MinGW-w64 and Linux under WSL passed bootstrap and portable tests. The tests use temporary files and a local HTTP server. Read the [library guide](portable-library.md) for commands and limitations.

- Verified JSON and CSV round trips, Unicode, numeric spelling, nesting limits, malformed records, exact CRLF output, binary byte validation before replacement, missing files, console input and graph and collection operations.
- Verified GET, POST, PUT, PATCH, DELETE, non-success status codes, timeouts, oversized responses, dropped connections and invalid response text. A separate Linux loopback HTTPS test used a temporary certificate. Native and Node clients rejected it by default and accepted it with a process-local curl CA bundle. No system trust settings changed.
- Chrome and Edge rendered the JSON and CSV example. Relay, Daymark and Pressroom passed in both browsers. The Rust-backed preview passed 52 native and 52 WASI tests on Linux. The two suites overlap.
- The native memory budgets and sanitizer checks passed. A separate Linux build ran the library integration program with AddressSanitizer and UndefinedBehaviorSanitizer. Windows formatting, Clippy and editor Node tests passed. The unpacked kit ran the JavaScript suite without Rust or Cargo.

## Phase 13 local memory checks

On Linux x86-64 under WSL, the original audit ran fresh native programs that replaced one dictionary key with `digits(i)`. The table shows resident memory in KiB from `/proc/self/status` at the end of the loop. Each cell is one run. Operating system and allocator differences can change the absolute numbers.

| Overwrites | Phase 12 at `4868d23` | Phase 13 |
|---:|---:|---:|
| 0 | 604 | 596 |
| 100,000 | 3,908 | 556 |
| 500,000 | 17,384 | 592 |

The separate [memory suite](../tests/memory.cjs) uses an uninstrumented executable per workload and a fresh process per sample. It compares peak resident memory (`VmHWM`) with the zero-iteration peak. Runs at 4,096 iterations have a 4 MiB early cutoff. At 100,000 and 500,000 iterations the following growth budgets apply.

| Workload | Baseline peak | Peak after 500,000 iterations | Growth budget |
|---|---:|---:|---:|
| Replace one dictionary value | 656 KiB | 740 KiB | 2 MiB |
| Reset the list every 128 appends | 616 KiB | 620 KiB | 2 MiB |
| Retain all 500,000 integers | 612 KiB | 4,736 KiB | 24 MiB |

A separate run combined five million overwrites with a 128-element list reset under a 32 MiB virtual memory limit. It preserved the original string alias and the final table and list values. Peak RSS was 660 KiB. When compiling the same Phase 13 compiler source to JS, the Phase 12 native compiler peaked at 8,652 KiB and the Phase 13 build at 7,044 KiB according to `/usr/bin/time -v`. Both reproduced the seed exactly.

Run `node scripts/bootstrap.mjs`, `node tests/portable.cjs` and `node tests/memory.cjs --sanitize` from the checkout on Linux with GCC and sanitizer libraries. The sanitizer builds run separately from the memory probes. The [lifetime fixture](../tests/memory.gran) matched JavaScript with collection forced at each checkpoint. The instrumented native compiler reproduced the JS seed. Neither AddressSanitizer nor UndefinedBehaviorSanitizer reported an error in these runs. The budgets cover these fixtures only. Future work includes pause-time measurements and longer service workloads.

## Phase 12 local checks

The audit snapshot at `cffe982` failed eight functional checks. Both controls passed. After the fixes, both controls and all eight [regression cases](selfhost.md#phase-12-correctness-checks) passed. Phase 13 addresses the separate allocation-growth observation above.

| Scope | Verification |
|---|---|
| Portable compiler | Ran `node scripts/bootstrap.mjs` and `node tests/portable.cjs` on Linux under WSL with only Node, GCC, the assembler and linker on PATH. Two JS generations matched the seed. Three C outputs matched and the native compiler regenerated the JS seed. Checked both drivers against JS and native builds. |
| Windows | Node 24 and MinGW-w64 GCC 16 reproduced the compiler. The standalone kit passed the full portable suite with both compiler drivers and both output targets. The GNU preview binary ran its version command. Rust formatting, Clippy and the VS Code extension's Node tests passed. |
| Browser | Chrome and Edge ran Relay and Daymark from portable output. Two tabs retained both new cards on reload. Additional tests exercised concurrent saves, stale Undo and Archive actions, draft preservation, a simulated quota failure, unreadable saved data and sequential saves without Web Locks. Both browsers also exercised preview Daymark and WASI Pressroom. |
| Preview | The bootstrap matched 15 modules. Its three bootstrap tests passed. The Linux release suites passed 52 tests per target with `GRAN_TARGET=native` and `GRAN_TARGET=wasm`. These suites overlap. The server test now waits for a complete readiness line. Five additional runs of `web_routes` passed on each target. |

Use the [portable guide](selfhost.md) for the compiler and browser commands. For the preview, build the release compiler with Cargo, run its `bootstrap` command and set `GRAN_TEST_BIN` to the resulting stage-two executable. Run `cargo test --release --locked` once with each target above. The WASI checks use the preview compiler. No hosted run or release is implied by these results.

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
