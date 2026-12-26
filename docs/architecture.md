# ADR 002 · A self-building GRAN front end with Rust code generation

For current native compilation, see the [freestanding compiler and runtime](internals/freestanding.md) and the [hosted direct backend](independent.md).

This decision describes the compatibility preview. See [the independent compiler](selfhost.md) for the GRAN front end that targets C and JavaScript directly.

Accepted for the 0.4 preview on 19 December 2026.

## Decision

The executable embeds its templates, prelude, standard library, web runtime and GUI adapter. The shared front end uses a subset of syntax supported by GRAN and Rust. A small [Rust entry point](../compiler/bootstrap.rs) builds the initial binary with Cargo. Later generations use the [GRAN entry point](../compiler/main.gran).

| Source | Responsibility |
| --- | --- |
| [syntax.gran](../compiler/syntax.gran) | Token groups, nested comments, literals, diagnostic positions and output spans |
| [lower.gran](../compiler/lower.gran) | Declarations, classes, interfaces, contracts, scripts, legacy loops and test functions |
| [project.gran](../compiler/project.gran) | TOML manifests, local modules, library dependencies, build locks and Cargo JSON messages |
| [assets.gran](../compiler/assets.gran) | Bundled libraries and project templates |
| [tools.gran](../compiler/tools.gran) | Source outlines and API discovery |
| [cli.gran](../compiler/cli.gran) | Arguments, process launching, tests and benchmarks |
| [temp.gran](../compiler/temp.gran) | Temporary host files and cleanup |
| [selfhost.gran](../compiler/selfhost.gran) | Native rebuild and fixed-point check |
| [coreparse.gran](../compiler/coreparse.gran) | Core 1 input limits, token normalization, grammar and AST |
| [corecheck.gran](../compiler/corecheck.gran) | Name resolution, type checking and structured HIR |
| [corex64.gran](../compiler/corex64.gran) | x86-64 code generation, native runtime and linking |
| [corevm.gran](../compiler/corevm.gran) | MIR lowering, verification and reference execution |
| [corejs.gran](../compiler/corejs.gran) | JavaScript emission, source maps and [browser bindings](browser.md) |
| [fullstack.gran](../compiler/fullstack.gran) | [Client and server builds](fullstack.md), shared records, JSON codecs and asset routes |

## Bootstrap protocol

1. `cargo install --path . --locked` builds the initial compiler. Its Rust entry point imports the same fourteen compiler modules that GRAN later compiles.
2. `gran bootstrap` prepares two build trees under `target/selfhost`, each with the same GRAN sources, embedded assets, dependencies and lockfile.
3. The installed compiler builds stage one from `main.gran`. Stage one builds stage two. Each build uses native release mode and its own Cargo target directory.
4. Compare the fifteen generated Rust modules byte for byte, then invoke stage two on the compiler's named tests. `GRAN_TEST_BIN` selects a built compiler for the external integration suite.

This checks a source-generation fixed point. It does not prove behavior, establish binary reproducibility or remove trust in the original bootstrap. The shared subset keeps the bootstrap small and avoids maintaining duplicate lexer and parser implementations.

## Trade-offs and end goal

Both paths reach the same optimizing Rust backend. This design prioritizes native execution and a reproducible bootstrap. The benchmark does not establish that handwritten Rust is intrinsically faster than GRAN. Most expressions retain Rust semantics. The cost is dependence on Rust syntax, diagnostics, toolchain installation and compile times.

GRAN inherits [ownership](https://doc.rust-lang.org/book/ch04-00-understanding-ownership.html) and [traits](https://doc.rust-lang.org/book/ch10-02-traits.html). [Rattle](https://github.com/anthropics/rattle) inspired the contract syntax. GRAN executes preconditions and postconditions at runtime. A successful check does not prove predicates.

The longer-term goal is an independent toolchain written in GRAN. To move beyond the shared subset, preserve a tested stage-zero release, migrate compiler modules to GRAN-only constructs and compare successive generations on the same corpus. The [Core 1 experiment](internals/core.md) introduces a GRAN-owned semantic checker, intermediate representations and reference machine. The [native experiment](architecture/native.md) emits x86-64 assembly from verified Core MIR. Keep the Rust backend as a comparison target until both implementations agree on diagnostics, program behavior and resource limits. The current release still requires Cargo and rustc.

## Runtime boundary

Native programs use the system ABI through Rust. The [desktop runtime](../granlang/desktop.rs) exchanges UTF-8 widget frames with [Tcl/Tk](../granlang/desktop.tcl). Native HTTP handlers run in a fixed worker pool. The optional [WASI host](../granlang/runner.mjs) uses Node and creates a fresh instance per HTTP request. See [the verification record](verification.md) for limitations.
