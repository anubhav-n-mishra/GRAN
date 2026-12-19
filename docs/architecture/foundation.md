# Independent foundation

Extends [ADR 002](../architecture.md). Decisions apply to the [Core 1 draft](../specification/core.md). A release gate needs executable evidence in [status](../status.md).

## ADR 003 · Memory and runtime

Use value semantics and immutable strings now. Frames own initialized locals and release them on exit. The single-threaded machine shares string data through non-atomic reference counts. Copies of handles cost constant time. Equality can scan the entire string. No string can reference another object, so cycles are impossible in this subset. Evaluate automatic reference counting for shared immutable aggregates before introducing a stable heap ABI.

| Model | Experience and implementation | Native, desktop and concurrency | WASM and JS boundary |
|---|---|---|---|
| Tracing | Easy cyclic graphs, complex root tracking | Heap headroom and marking pauses can affect UI, needs thread coordination | Linear memory collector and explicit host roots |
| Manual reference counts | Simple runtime, burdens callers | Header per object, predictable decrements, shared counts need atomics | Portable with explicit host retain/release |
| ARC | Compiler inserts retains and releases | Same headers, cascaded destruction can stall frames, atomics only for shared objects | Handle table needs explicit disposal |
| Ownership and loans | Low runtime cost, difficult lifetime inference and diagnostics | Deterministic drops, exclusive mutation helps prevent races | Efficient linear memory, foreign views need bounded lifetimes |
| Regions | Simple bulk lifetime, escaping values need promotion | Fast request cleanup, long-lived windows can retain dead data, isolate regions per task | Reset invalidates host views |
| Hybrid | Flexible, costly to specify interactions | Additional metadata and synchronization | Requires agreement on both heaps |

For ARC trials disallow strong cycles by construction in immutable data. Use weak back edges for mutable graphs, explicit unsubscribe on UI teardown and leak tests across host callbacks. Weak upgrades must return optional handles. Defer shared mutation until task isolation and synchronization rules exist. Require explicit close for external resources. No general memory safety guarantee. Existing native builds still use Rust ownership.

## ADR 004 · Execution and code generation

Build a checked reference machine first. Recursive descent handles declarations and blocks. Precedence climbing handles binary operators in linear token visits, avoiding a parser generator. A global signature pass followed by nested local tables supports forward calls. Typed HIR records local slots and function indices and retains branches and loops. Stack MIR flattens control flow into jumps. Verify stack effects and destinations before dispatch. Explicit join values become useful for dataflow and optimization in phase 2.

Keep Rust to LLVM as the existing optimizing path for Linux and Windows x64. Direct LLVM offers broad targets, optimization and debug metadata at the cost of toolchain coupling, compile latency and careful undefined-behavior handling. Prefer a Cranelift object emitter for the first independent prototype given its Rust integration and simpler development pipeline. Validate calling conventions, checked arithmetic and linker behavior before adoption. Compare clean and incremental build time, binary size and representative workloads against the existing path before considering direct LLVM. No new backend dependency now.

## Target and library boundaries

The reference machine has per-call locals, temporary operands, bounded recursion and an instruction budget. Its sole host operation is line output. Portable core owns types, collections, math, encodings, parsing and Result. Keep files, process, environment, clocks, randomness, sockets, sync and async behind explicit host interfaces. Separate HTTP, UI, desktop, database and model adapters from compiler analysis. Reuse audited crypto providers. Document availability, errors and costs with each API. Existing granlang assets remain on the preview path.

Plan JS modules from checked IR with source maps, BigInt checked to i64 and explicit Unicode conversions. Route compute-heavy functions through WASM using length-delimited UTF-8, checked offsets and explicit buffer ownership. DOM access belongs to typed bindings on the main thread. Dispose listeners and cancel tasks on unmount. Share schemas across targets, validate at each boundary and reject server-only imports transitively. The current Node WASI runner supplies no browser DOM.

## Threat model

Protect host files, credentials, availability and build integrity. Treat input, manifests, plugins and foreign buffers as hostile at trust boundaries.

| Surface | Threat and control |
|---|---|
| Compiler | Deep nesting, giant literals and terminal escapes can exhaust resources or mislead readers. Bound reference input and depth, use checked arithmetic, test malformed UTF-8, isolate inspection of hostile files and sanitize logs. |
| Runtime | Recursion, growing output and allocation can exhaust the host. Fuel and call limits are partial defenses. Enforce OS memory, output and wall limits externally. |
| Packages and builds | Build scripts and macros execute with user rights even during checks. Use trusted checkouts, locked and reviewed dependencies, isolated workers without secrets, argument vectors and restricted network. Lockfiles alone cannot establish trust. |
| Desktop | Traversal, symlink races and shell injection threaten user data. Use scoped handles, atomic writes, least privilege and structured IPC. Never evaluate widget input as code. |
| Browser | XSS, forged messages and sandbox escapes require text sinks, CSP, origin and schema checks, explicit grants and separate origins. Never embed server secrets. |
| FFI | Corrupt lengths, invalid tags, stale pointers and cross-thread races require bounded decoding, lifetime validation and synchronized handle tables. Keep unsafe adapters small and separately audited. |

These are requirements for exposure. Local execution assumes trusted input. Before any playground, isolate compilation from execution in disposable restricted workers with no credentials, denied network, private limited filesystem, CPU, memory, output and timeout quotas. Verify denial and teardown on each host.
