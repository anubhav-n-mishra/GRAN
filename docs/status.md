# GRAN project status

Two compiler paths coexist. The [portable compiler](selfhost.md) now rebuilds itself from GRAN source without Rust or Cargo. The 0.4.1 preview retains its Rust backend and wider library coverage. [Milestone gates](../ROADMAP.md) are separate from release versions.

| State | Evidence or boundary |
|---|---|
| [Phase 16](portable-async.md) | Native and Node builds run async functions with typed tasks. A loopback dashboard serves concurrent WebSocket echoes and HTTP events. Tests cover incremental downloads, suspension, garbage collection and protocol handling. |
| [Phase 15](portable-services.md) | Native and Node programs can serve loopback HTTP, overlap outgoing requests, use SQLite and stream files. Local tests cover concurrent clients, cancellation, rollback and persistence across restarts. |
| [Phase 14](portable-library.md) | The portable library supports in-memory data and algorithm modules on every portable target. Files, console and HTTP require Node or a native executable. The synchronous client uses curl. |
| [Phase 13](selfhost.md#phase-13-native-memory-management) | The self-hosted native runtime reclaims unreachable values. [Linux memory checks](verification.md) cover overwrites, bounded lists and growing lists. |
| [Phase 12](selfhost.md#phase-12-correctness-checks) | All eight audit regressions passed. |
| Self-hosted compiler | JS and native compilers reproduced the same seed and native C source on Linux x86-64 and Windows with GCC. The web target generated Relay and Daymark. |
| Implemented and verified locally | Core 3 source through reference execution and Linux x86-64 native binaries, six inspection commands, schema 1 checks and diagnostics. Private Cargo install on Linux x64 under WSL. Fifteen generated modules matched across compiler generations. |
| Portfolio | [Phase 10](portfolio.md) is built and tested locally in a separate checkout. Deployment is pending. |
| Stability | [Phase 11](stability.md) adds local evidence and release checks. External trials and final review are outstanding. |
| Editor | [Phase 8](../editors/vscode/README.md) includes live compiler diagnostics, lexical suggestions and linting, document formatting and Core reference debugging. The VS Code host test ran on Windows with a WSL compiler. |
| Desktop | [Notebook](desktop.md) passed native and WASI package tests on Linux and a WASI smoke test on Windows. Both require Tk. |
| Full stack | [Pressroom](fullstack.md) passed native and WASI HTTP tests under WSL and Chrome and Edge interactions against WASI. Route strings remain dynamic. |
| Experimental | [Core 3](specification/core3.md) is opt-in. The reference ISA and dumps may change. Preview projects still use Rust and Cargo. |
| Implemented but unverified here | Portable compiler execution on macOS, hosted CI for Phase 16 and package distribution. |
| In progress | Conformance coverage for the overlap between the two language paths. Tests compare arithmetic, generics, records, imported functions, pattern matching, error paths and recursion. The broader Phase 3 roadmap still includes optional types and formatting. |
| Planned | Additional native architectures, generic records, nested imports, richer patterns, editor partial trees, warning levels, interpolation, broader fuzzing, browser and application gates. |
| Windows | The GNU preview executable reported version 0.4.1. The self-hosted compiler ran with MinGW-w64. MSVC was not tested. |
| Deprecated | No command or syntax deprecated by this experiment. |

## Phase 4 services

The native application host now supports async routes, timers, spawned tasks and SQLite transactions. [The REST example](services.md) passed live CRUD, rollback, concurrent write and restart tests under Linux. Native and WASI web adapters share named path matching. The experimental [JavaScript target](browser.md) also builds reactive Core applications. Daymark passed interaction checks in Chrome and Edge on Windows. HTTP clients, middleware chains and services in the independent Core backend remain open.

## Reproduce

On Linux x86-64 with GCC and a native linker, Rust, wasm32-wasip1 and Node installed, run from the repository root.

~~~sh
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo install --path . --locked --root target/core-tools
target/core-tools/bin/gran bootstrap
export GRAN_TEST_BIN="$PWD/target/selfhost/stage2/target/release/gran"
GRAN_TARGET=native cargo test --release --locked
GRAN_TARGET=wasm cargo test --release --locked
~~~

On x86-64 Linux the suites cover two compiler unit tests, two cross-target tests, five shared front-end tests, twenty application integration tests, three JavaScript tests, eight reference integration tests and twelve Core integration tests. The target variable selects the preview application backend. Reference execution stays on the host. Bootstrap separately runs three embedded tests. Windows checks used Rust 1.100.1. The VS Code grammar, completion and formatting suite runs with npm test in editors/vscode.

Review [compiler internals](internals/core.md) and [threats](architecture/foundation.md) before extending the implementation. Existing [release evidence](verification.md) describes earlier revisions.
