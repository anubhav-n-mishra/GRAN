# Changelog

## Unreleased

- Added experimental [native host kits](docs/native-host.md) and offline installers for x64 and ARM64. The new profile builds with the host C toolchain and runs without Node.js.
- Serialized served browser updates in IndexedDB. Rebuild all tabs before the [storage migration](docs/browser.md#saving-across-tabs).

## 1.0.0.0-testing

The package and compiler identify this testing prerelease as `1.0.0-testing.0`. [Installation](docs/install.md) covers the portable package and Linux x64 installer. The Windows native hold and independent review remain open.

### Self-hosted compiler

- Reduced initial Windows stack commitment and native heap waste. Optimized checked integer loops, immutable string traversal, file validation and stable integer sorting. See the [native comparison](benchmarks/native/README.md).
- Added [standalone compiler and application builds](docs/freestanding.md#exclude-optional-system-libraries) without SQLite or outbound DNS/HTTPS providers. Added `gran fetch PROJECT --from DIRECTORY` to verify and import offline packages.
- Added [GRAN SQL](docs/gran-sql.md) with up to 32 tables, inner and left joins, typed columns, parameter binding and cross-table transactions. Older single-table files upgrade on committing a second table. The standalone task API uses a separate `.gsql` data file.
- Added nonblocking IPv4 and IPv6 connections and writes, hostname and HTTPS jobs, concurrent Redis operations and an [async client](examples/portable_async_client.gran). Local Windows and Linux runtime checks passed.
- Fixed the Linux installer leaving an extra blank line in the shell profile after uninstall. Both Linux profiles now check exact profile contents after repeated installs and removal.
- Added the [edition 1 contract](docs/specification/gran-1.md), [migration guide](docs/migration-1.md), [native comparison](benchmarks/native/README.md), standalone application tests and cross-profile rollback checks.
- Documented the [Windows quarantine and bootstrap investigation](docs/windows-investigation.md). Added a [read-only Defender report](scripts/windows-review.ps1) and static PE checks. Distribution remains on hold.
- Ported the connection registry, HTTP jobs, incremental downloads, streaming replies, WebSocket server, Redis client and worker orchestration to the GRAN runtime. [Run the native examples](docs/native-services.md).
- Added a single-writer GRAN key-value store and [persistent counter](examples/portable_counter.gran). SQLite statements, binding and row handling are written in GRAN and call the OS database engine.
- Added automatic signed CRL retrieval through `GRAN_CRL_ORIGINS`. Added Java TLS interoperability checks and corrected the Windows package size error. The unchanged Windows regression suite now passes locally. The original Defender verdict remains open.
- Implemented the [TLS 1.3 and 1.2 profiles](docs/internals/freestanding.md#https-peer-lifecycle) in GRAN for full clients and both x64 listener profiles. Removed WinHTTP, GnuTLS, OpenSSL, libcurl, Mbed Crypto and Mbed X.509 from these paths. Windows uses Winsock, Crypt32 root enumeration and BCryptGenRandom. Local Windows runtime tests passed. The historical detection remains under review.
- Added automatic software AES-GCM fallback and [automatic online and local signed revocation lists](docs/native-services.md#certificate-revocation) to GRAN’s SHA-2, P-256, RSA-PSS and X.509 support. WebSocket upgrades use SHA-1.
- **Compatibility change**. TLS 1.2 requires extended master secret, secure renegotiation signaling and ECDHE with P-256 and AES-128-GCM. The [listener](docs/native-services.md#serve-https-on-loopback) requires an RSA certificate and matching unencrypted PKCS#8 key. Independent security review is pending.
- The older Linux WebSocket backend now uses AF_ALG. Fixtures generate temporary identities without an external certificate CLI.
- The freestanding HTTP server now enforces the same 64 KiB request body limit as hosted services. Larger requests receive 413.

### Self-hosted 0.1.0-beta.3-dev

- Added an experimental [freestanding compiler and runtime](docs/freestanding.md) for Windows and Linux x64. Rebuild from one executable or a trusted checkout. The hosted backend remains available for the wider service set.
- Moved native project setup, dependency resolution, locks and tests into GRAN. Added `--embed` for text assets and [Pricebook](examples/pricebook.gran) as a standalone application.
- Added [per-user installers](docs/install.md) with pinned downloads, offline archives, PATH management and uninstall support. The default online download is still beta.1.
- Added isolated rebuild, runtime, installer and detached-application checks. See the [verification record](docs/verification.md) before distributing a build.

## Self-hosted 0.1.0-beta.1

- [Install the beta](docs/install.md) from a GitHub-hosted npm tarball or download the standalone Windows or Linux x64 kit. The Rust preview keeps its separate version and installation method.

- Native and project builds now reject malformed UTF-8 consistently. A detached direct compiler requires a trusted `GRAN_HOME` instead of borrowing runtime files from the project. Package caches reject directory links. Native output uses a fixed-size decoding buffer.
- The [release checks](docs/stability.md) now include detached archive signature verification, complete kit inventory and runtime input checks. Verify a fresh extraction with its matching verifier before adding files. Rebuild existing local runtime descriptors before bundling.

- The [new x64 compiler](docs/independent.md) emits Windows PE and Linux ELF executables, including itself. It uses a prepared runtime and supports direct native builds and runs. Portable projects also gain pinned HTTPS libraries and a full-stack Pressroom build. The existing seed, C and preview paths remain available.

- [Phases 17–24](docs/portable-development.md) extend portable GRAN with enums, optional values, typed lists, captured integer arithmetic, interpolation, local project locks and tests, Tk windows, ordered worker maps, task cancellation, HTTPS and Redis adapters, LSP and terminal debugging. The direct ELF target covers Linux x64 integer programs. The experimental kit now includes migration checks and a file manifest. Preview commands and release versions are unchanged.

- [Phase 16](docs/portable-async.md) adds async functions, typed tasks, a cooperative scheduler, streaming HTTP GETs and replies, and WebSocket text servers to self-hosted GRAN. The portable kit includes a live dashboard and integration tests.

- [Phase 15](docs/portable-services.md) adds loopback HTTP servers, pollable HTTP jobs, SQLite with positional parameters and transactions, and binary and line-oriented file streams to the native and Node targets. The portable kit includes a persistent tasks API, a parallel client and loopback integration tests.

- [Phase 14](docs/portable-library.md) adds eleven bundled GRAN modules, recoverable text and binary file operations, JSON and CSV codecs, console input and a synchronous curl-backed HTTP client. The self-hosted compiler includes referenced modules in its output. Browser builds reject host-only APIs.
- Fixed input handling for the Node launcher and doubled carriage returns in native Windows CSV output. Added portable examples and cross-target tests with a local HTTP server.

- [Phase 13](docs/selfhost.md#phase-13-native-memory-management) adds automatic collection in self-hosted native programs, growable list buffers, dynamically sized dictionary buckets and copy-on-write text snapshots. Rebuild native executables and regenerate C to use the new runtime.
- Added cross-target lifetime tests and Linux checks for memory growth, invalid accesses and undefined behavior.

- [Phase 12](docs/selfhost.md#phase-12-correctness-checks) fixes native result declaration order, checks interface membership and `Self` signatures, rejects overflowing floats, parses compact type annotations and unused generic bodies, and preserves script diagnostic positions.
- Relay now coordinates writes across tabs where Web Locks are available, warns on stale actions and reports memory-only changes. The preview test harness waits for a complete server address before connecting.

- Added an experimental [self-hosted compiler](docs/selfhost.md) with native C, JavaScript and web output. The checkout's Windows launcher now selects it. Existing preview users should invoke the installed 0.4.1 compiler for Cargo-based workflows. The installed command is unchanged.
- Added [Relay](examples/relay/main.gran), an offline project board with priority filtering, archive, restore and single-step undo.

- Added cross-target conformance cases, a Markdown link check, repeatable native and WASI measurements, package verification and a Linux upgrade and rollback drill. See [compatibility and release checks](docs/stability.md). The compiler version stays at 0.4.1 preview.

- VS Code 0.2.0 adds live buffer diagnostics, completion, formatting, lint warnings and Core debugging. The compiler exposes `check --stdin` and `debug --reference`. See the [editor guide](editors/vscode/README.md).

- Added desktop release folders for native and WASI, multiline editing, file dialogs and discard confirmation. [Notebook](docs/desktop.md) demonstrates saving and reopening UTF-8 documents.

- Added `gran new NAME --fullstack`, shared records, generated JSON codecs, browser GET and POST requests and embedded client assets for native and WASI. Try [Pressroom](docs/fullstack.md).

- Added Core JavaScript and HTML output, inline source maps, checked DOM bindings and a [reactive task planner](docs/browser.md) with browser history and local storage.

- Added named HTTP path parameters on native and WASI, optional native Tokio and SQLite adapters, and a [persistent tasks API](docs/services.md). Colon-prefixed route segments now capture parameters. Direct Request literals need a params map.

- Core 3 adds floating-point arithmetic, generic functions, static interface implementations, sibling module loading, exhaustive match statements and Result propagation. Added two runnable programs and updated VS Code numeric highlighting.

- Added direct x86-64 assembly and standalone builds for Core via GCC, unsigned integers and bytes, lists, sets, nominal records and inline function modules.

- Added opt-in Core 1 checking and execution, token through MIR inspection, multi-function diagnostics and cross-backend regression tests.

- Bundled JSON and CSV parsers and writers with line and column diagnostics, runnable examples and round-trip tests.

- Added nested inline modules and qualified names for their declarations in `gran outline`.
- Added binary file reads, writes and appends.
- Added list transformations, a runnable example and native and WASI regression coverage.

## 0.4.1

- Added [collection types and algorithms](docs/algorithms.md), map and set literals, a route planner and a working Two Sum example.
- Added bounded generic classes and support for callback bounds in function declarations. API search now associates generic methods with their type.
- Expanded GRAN expressions in assertions and normalized punctuation in generated test names. Check any test filters that relied on repeated underscores.
- Fixed the inventory and Hello World examples. CI now tests the [VS Code grammar](editors/vscode/README.md) and packages an installable VSIX.

## 0.4.0

- Replaced the LLVM JIT toolchain with a Rust bootstrap and a self-hosted GRAN compiler that emits Rust. The original implementation is available in `legacy/`.
- Added native builds, optional WASI execution, and templates for console, web, desktop, and library projects.
- Added project checks, named tests, JSON diagnostics, library search, source outlines, and a bootstrap verification command.
- Updated the current toolchain to Apache License 2.0. The original LLVM implementation retains its MIT license.

The compiler and language are experimental. Code written for the original LLVM implementation may need changes. See the [language reference](LANGUAGE_SYNTAX.md) for the current syntax.
