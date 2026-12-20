# GRAN charter and engineering gates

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

Keep one Cargo package with stage modules until independent consumers justify more crates. Expand tests alongside each phase. Add fuzzing, resource regression and target benchmarks before broadening trust. Consult [status](docs/status.md) for evidence.
