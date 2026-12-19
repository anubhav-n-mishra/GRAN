# GRAN project status

Local working tree on the 0.4.1 preview line. [Milestone gates](../ROADMAP.md) are separate from release versions.

| State | Evidence or boundary |
|---|---|
| Implemented and verified locally | Core 1 source through reference execution, four inspection commands, schema 1 checks and diagnostics. Private Cargo install on Linux x64 under WSL. Twelve generated modules matched across compiler generations. |
| Experimental | [Core 1](specification/core.md) is opt-in. The reference ISA and dumps may change. Preview projects still use Rust and Cargo. |
| Implemented but unverified here | New compiler execution on Windows and macOS, hosted CI and package distribution. |
| In progress | Conformance coverage for the overlap between the two language paths. Arithmetic and recursive fixtures provide initial differential evidence. |
| Planned | Independent native code generation, richer types, modules, editor partial trees, warning levels, interpolation, broader fuzzing, browser and application gates. |
| Blocked locally | Windows native linking needs the missing MSVC linker. Windows formatting and Clippy checks are available. |
| Deprecated | No command or syntax deprecated by this experiment. |

## Reproduce

On Linux with a native linker, Rust, wasm32-wasip1 and Node installed, run from the repository root.

~~~sh
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo install --path . --locked --root target/core-tools
target/core-tools/bin/gran bootstrap
export GRAN_TEST_BIN="$PWD/target/selfhost/stage2/target/release/gran"
GRAN_TARGET=native cargo test --release --locked
GRAN_TARGET=wasm cargo test --release --locked
~~~

The local suites cover two compiler unit tests, five shared front-end tests, fifteen preview integration tests and six reference integration tests per target. The target variable selects the preview application backend. Reference execution stays on the host. Bootstrap separately runs three embedded tests. Windows checks used Rust 1.100.1. The VS Code grammar suite runs with npm test in editors/vscode.

Review [compiler internals](internals/core.md) and [threats](architecture/foundation.md) before extending the implementation. Existing [release evidence](verification.md) describes earlier revisions.
