# GRAN charter and engineering gates

The [freestanding development build](docs/freestanding.md) runs on Windows and Linux x64. Follow the [local verification record](docs/verification.md) for tested behavior and the [stability checklist](docs/stability.md) for work still required before 1.0. The service milestones below describe the broader hosted toolchain.

Anubhav Mishra · Amvelt · Apache-2.0

GRAN aims to let one team build a CLI, service, browser client and desktop app with shared typed business logic. Optimize for understandable behavior, immutable defaults, recoverable errors as values, explicit capabilities and reproducible builds. Require a motivating program, precise semantics, diagnostics, target contract and positive and negative tests before admitting a feature. Document breaking changes by language edition. Do not silently reinterpret existing files.

The 0.4.1 preview already ships Rust-backed builds, a self-build check, contracts, libraries, Cargo integration, a WASI host and editor support. Rust still determines much of its meaning. [Core 3](docs/specification/core3.md) is an opt-in experimental profile to establish independent semantics. Preserve existing commands as comparison oracles. Tool versions stay separate from phase numbers.

| Phase | Work and exit evidence |
|---|---|
| 0 Design | Review the charter, grammar, [decisions and threats](docs/architecture/foundation.md) against the checkout. Resolve ambiguity before coding. |
| 1 Foundation | Reuse source tokens and diagnostics, parse functions, check scoped typed trees, lower and verify executable instructions. Install locally, inspect all four stages, execute recursive and iterative examples, reject malformed input before effects and compare common programs with native and WASI. |
| 2 Native | Add modules, records, collections, a portable ABI and verified control-flow IR. Run independent binaries on Linux and Windows x64 against reference fixtures. |
| 3 Language | Exercise generics, interfaces, matching, optional and result values, lifetimes, tests, formatting and locked manifests with a packaged CLI. |
| 4 Services | Run a database REST suite including routing, async cancellation, malformed JSON, logging and rollback. |
| 5 Browser | Emit JS with maps and DOM bindings. Exercise reactive forms and navigation in multiple browsers without handwritten application JS. |
| 6 Full stack | Package a client and server sharing validation. Reject server imports in client builds and test wire compatibility. |
| 7 Desktop | Launch a packaged window, use dialogs and persist files on supported hosts. |
| 8 Tooling | Have a fresh user install, create, edit with live diagnostics, lint, document, debug, test and build. |
| 9 AVIRITI | Deferred. Exercise opt-in permissions and denial in isolation, repeat compatibility suite in stock browsers. |
| 10 Portfolio | [Local portfolio](docs/portfolio.md) with reproducible source, versions, measurements, limitations and case study. Deployment remains pending approval. |
| 11 Stability | [Release checks](docs/stability.md) cover compatibility, conformance, review, benchmarks and rollback. Independent trials and stable release approval remain open. |
| 12 Correctness | [Eight audit regressions](docs/selfhost.md#phase-12-correctness-checks) covered by portable compiler and multi-tab browser tests. Compare both compiler outputs and preserve rejected programs as negative tests. |
| 13 Memory | [Native memory management](docs/selfhost.md#phase-13-native-memory-management) preserves aliases under forced collection and tests peak memory for fixed and growing workloads on Linux. |
| 14 Library | [Portable modules](docs/portable-library.md) cover collections and algorithms, files, console, JSON, CSV and HTTP. Compare JS and native output, test I/O against local fixtures and verify browser restrictions. |
| 15 Portable services | [Run the tasks API](docs/portable-services.md) on native and Node targets. Verify partial requests, overlapping HTTP jobs, cancellation, database rollback and persistence, bounded file copies and browser diagnostics. |
| 16 Async I/O | [Run the live dashboard](docs/portable-async.md) and exercise task suspension, overlapping requests, HTTP streams, fragmented WebSocket messages and garbage collection on native builds. |
| 17 Language | [Enums, options, typed lists, integer closures and interpolation](docs/portable-development.md#17-model-data). Compare Node and native output and reject invalid combinations. |
| 18 Projects | [Local dependencies](docs/portable-development.md#18-create-a-locked-project) with transitive hashes, cycle detection and project tests. |
| 19 Desktop | [Native Notes](docs/portable-development.md#19-launch-a-native-window) with Tk controls, dialogs and a saved note. Verify real controls under Xvfb. |
| 20 Concurrency | [Ordered native integer maps](docs/portable-development.md#20-coordinate-work), bounded task queues and unit cancellation. |
| 21 Services | [HTTPS gateway and Redis](docs/portable-development.md#21-serve-https-and-use-redis). Test certificate verification, policy, limits and RESP2 text round trips. Deployment review remains open. |
| 22 Tools | [Editor and terminal workflows](docs/portable-development.md#22-inspect-a-program) with unsaved buffers, LSP, breakpoints and local inspection. |
| 23 Direct output | [Linux x64 ELF](docs/portable-development.md#23-cross-compile-a-linux-x64-binary) for integer control flow. Verify identical output from two compilers, arithmetic overflow and rejected syntax. |
| 24 Migration | [Compare programs and verify a Rust-free kit](docs/portable-development.md#24-migrate-and-verify). Preview parity, independent trials, external review and stable release approval remain open. |
| Independent native builds | [Direct Windows and Linux x64 compilers](docs/independent.md) reproduce three generations with an empty tool PATH. Verify the runtime, unpacked kit, package pins and Pressroom client. Keep stable promotion gated by the release checklist. |

Keep one Cargo package with stage modules until independent consumers justify more crates. Expand tests alongside each phase. Add fuzzing, resource regression and target benchmarks before broadening trust. Consult [status](docs/status.md) for evidence.

## Future: portable WebAssembly target

Preserve the existing freestanding native backend and its six OS/CPU targets. Add an optional WebAssembly backend to the self-hosted compiler, rather than requiring a VM for existing native programs. The historical Rust-backed preview's WASI host is prior work, not evidence that the current self-hosted compiler can emit portable WebAssembly binaries.

- **Design and prototype:** define the portable target contract and supported GRAN subset; lower checked typed instructions directly to a valid `.wasm` module with a documented memory layout, runtime ABI, traps and deterministic checked arithmetic. Start with a minimal console program and a proposed `gran build --wasm` command; the flag is not available until implemented.
- **Portable runtime:** implement managed values, garbage collection, strings, collections, calls and errors with the same language semantics as native. Use explicit WASI capabilities for console and files in compatible standalone runtimes; provide a distinct browser host interface. Reject unsupported native imports with useful diagnostics. Native OS APIs and browser APIs are not automatically portable.
- **Verification and release gate:** compile one source once and execute the identical module (verified by SHA-256) on compatible Windows, Linux and macOS hosts on x64 and ARM64. Compare output, traps and resource limits against the native and reference backends, exercise sandbox/capability denial, fuzz the emitter, measure startup and memory, and document supported runtime versions and features. Promote only after reproducible cross-platform executions and independent review.

The goal is native execution without an extra language runtime when desired, and a separate portable artifact when a compatible WebAssembly host is available. No claim of Java-style portability for current native executables or the entire standard library is made.
