# GRAN verification record

## Native desktop installer checks

The [direct desktop run](https://github.com/anubhav-n-mishra/GRAN/actions/runs/52100169187) at `a7992b4` passed all six installer jobs on Windows, Linux and macOS for x64 and ARM64. The earlier hosted run at `b9fee86` used a system C toolchain. See [the desktop guide](native-host.md) to reproduce the current tests.

- Each job checks its runner CPU. The harness sets `CC` to a nonexistent executable, isolates the installed compiler’s PATH, and verifies that neither a backend directory nor the JavaScript seed ships with the compiler.
- The tests reject a bad archive digest, reinstall to a temporary prefix, initialize and test a project, exercise async tasks, workers, storage and SQL, and verify that rebuilding produces identical compiler bytes. The macOS tests also run `codesign --verify --strict`.
- After uninstall and PATH restoration, a detached binary must print `42`. A second detached binary starts the SQLite REST example on a dynamically assigned loopback port and answers requests to `/health` and `/tasks`.
- The current suite also checks images emitted by each rebuilt compiler for all six targets. It runs native binaries on the matching OS. A foreign header check by itself does not verify execution.

The harness uses Node to drive tests and build the initial compiler. Browser interactions have [separate coverage](../tests/relay.cjs). This evidence does not establish publisher trust, notarization, exhaustive TLS interoperability or a Windows Defender verdict.

## Freestanding beta.4-dev local verification

**Windows release hold.** The December 23 Windows freestanding `tests/portable.cjs` run and a repeat both stopped on the fourth executable, generated from [core_trace.gran](../examples/core_trace.gran). That program prints the integer expression `2 + 3 * 4`. Node reported `spawnSync ... UNKNOWN`. Direct execution reported a Windows virus or unwanted software block. Defender recorded `Trojan:Win32/Bearfoos.A!ml` and a quarantine action with intelligence version 1.467.143.0 and engine 1.1.26110.10. The previous development compiler’s output for the same input was also blocked. The detection remains unresolved. Successful compilation and reproducible builds cannot establish that a binary is safe.

The [Windows investigation](windows-investigation.md) records the local bootstrap comparison and the one sample hash verified against Defender telemetry. Keep protections enabled and the quarantined output isolated. Hold distribution pending an independent review of the compiler source, bootstrap provenance, emitted program and detection report. Seek vendor review through an approved channel before treating this as a false positive. Retest the unchanged suite under normal protections and record the result before lifting the hold. No sample has been submitted externally.

### Windows runtime and interoperability results

All 15 native suites passed on the local Windows x64 machine across multiple invocations. This includes the unchanged portable regression suite, scheduler, projects, services, standard library, Redis, package handling, primitive vectors, HTTPS client and server, freestanding runtime, image imports, async networking, documentation examples and installer. The package test caught a generic error for a response above 1 MiB. The Windows fetcher now reports an oversized response and the regression passed. The junction and installer tests required normal filesystem and PowerShell module access. Both installer profiles used private PATH files. No real user PATH was changed.

Three compiler generations matched on Windows. The full compiler SHA-256 was `59c19b004d784949100a0a92effd3d45be2a7d79d9ffe118252a1cff09d5d4fe`. The standalone compiler produced `3522a5d73705fdf4f7c0c830a716b6a652a167680021493aa292f82339a23021`. See the [incident follow-up](windows-investigation.md#current-build-retest) for the difference between these results and the historical quarantine.

The [Java interoperability harness](../tests/jsse.mjs) runs a separate [JSSE peer](../tests/TlsInterop.java) and JCA signature checks. On Windows, SunJSSE negotiated TLS 1.3 and 1.2 with GRAN in both roles. Java confirmed the fixture issuer signatures, detected a modified CRL signature and agreed on expiry and revoked serials. Run `node tests/jsse.mjs target/freestanding` with a JDK 17 or newer on PATH. Java is a test dependency only.

On Windows and Linux the [HTTPS suite](../tests/https.mjs) checked automatic CRL retrieval using a private three-level hierarchy. Successful requests fetched both DER lists. Untrusted paths and unauthorized origins produced no lookups. Revocation, bad signatures, incorrect issuers, stale or unsupported lists, oversized replies, malformed data, outages and redirects blocked application data. The tests passed with CPU dispatch and with software crypto forced on. These are functional tests against independent implementations. An external security review of the implementation, trust policy and key management is still required.

### Follow-up networking and standalone checks

Local verification on Alpine Linux x86-64 under WSL passed all 15 native suites in the commands below. Three identical compiler generations and the explicit source rebuild produced SHA-256 `64d3b2782c3b7d1d6ee60581ef455e91931dd46f0635f29171c33c8b3f6eca57`. The standalone rebuild produced `5c3f4975fb02ae03ab615a0932cbb073fba81b0ed839996b63fbecd60d43b99d`. These identify local development outputs only. In the previous standalone dashboard check the client printed `Health {"ok":true}` and `Home status 200` against the standalone dashboard. No transfer directory remained after normal shutdown.

The JS-only portable, standard, project, service, Redis, async, language evolution, gateway, package and tooling suites passed. Archive signature and VS Code extension checks passed. The historical checks below refer to different builds.

The [async network fixture](../tests/async-network.mjs) runs without tools on PATH. It checks that a standalone compiler preserves its configuration after rebuilding, rejects SQLite and returns an explicit transport error for HTTPS. A fixture holds a 4 MiB upload until a second request arrives. Another pauses a 4 MiB response and checks that a new client can receive a reply before the slow reader resumes. The tests also cover compressed and expanded IPv6 loopback URLs, bad address syntax, offline imports with missing and modified sources, all five HTTP methods, interim responses, malformed addresses, cancellation and stale handles.

On Alpine Linux under WSL, the [async suite](../tests/async.cjs) repeats its binary download and concurrent requests through an ephemeral HTTPS server with a disposable trusted certificate. The peer withholds the remainder of the body until the client reads its first byte and starts two more requests. The [Redis fixture](../tests/redis.cjs) waits for two concurrent GETs before sending fragmented replies. The [image checks](../tests/native-imports.mjs) inspect the PE imports and ELF headers of 28 images across both profiles and targets. The checks verify the entry point, ASLR and NX flags, section boundaries and the absence of writable executable sections. The Linux resolver helper lists libc as its only direct shared library. The Linux HTTPS listener has no dynamic imports. Both Windows listener builds import `BCryptGenRandom` for entropy and omit CNG signing, key agreement and encryption APIs. Full Windows clients and the compiler import Winsock, Crypt32 and BCrypt. The combined client and listener fixture checks linkage in the same image. The checks reject WinHTTP, Mbed, GnuTLS and OpenSSL library imports. Static inspection does not exercise Windows networking, thread lifetime or installer behavior.

The [primitive checks](../tests/crypto.mjs) compile an isolated copy of the private runtime. They compare SHA-1 and SHA-2 across padding boundaries, check a published AES-128 block vector, compare AES-GCM output against Node, reject modified tags and check P-256 and P-384 coordinates and invalid points. Both automatic CPU selection and forced software mode run the vectors, including TLS 1.2 record headers, empty plaintext and a modified sequence number. The forced software build also ran client and server interoperability tests. This caught a five-second deadline interrupting a progressing 4 MiB reply. After optimizing software GCM and bounding final responses by both idle time and total time, the slow-reader fixture passed. Physical older x64 hardware remains untested. These are correctness checks. They do not establish security against side channels or replace independent review.

The [native HTTPS fixture](../tests/https.mjs) uses disposable certificates for `localhost` and `127.0.0.1`. With an empty executable search path, the client rejects untrusted, expired, client-only and wrong-identity certificates. Both RSA and ECDSA identities work. A three-level chain with a P-384 intermediate succeeds. A locally anchored path also succeeds with a redundant cross-certificate. A different key with the same issuer name fails. Negative fixtures cover an invalid issuer signature, a missing intermediate, a non-CA issuer, incorrect key usage, path-length and name constraints, and an unknown critical extension. TLS 1.2-only RSA and ECDSA peers succeed. A wrong TLS 1.2 identity fails. A valid pair of signed CRLs passes. Revoked leaves, revoked intermediates, absent, incomplete, duplicate, stale, modified and delta lists fail before HTTP. The server observes no application request on these failures. Positive checks verify the Host header, DNS SNI, a chunked body and a redirect returned to the caller. A short response with a larger declared length fails. A separate [public example](https://raw.githubusercontent.com/anubhav-n-mishra/GRAN/v0.1.0-beta.1/examples/core_rates.gran) and [example.com](https://example.com/) both returned HTTP 200 with system trust and no custom bundle on the final run. Earlier public checks exposed a timeout and a redundant cross-certificate. The helper now bounds non-final connection attempts, and the verifier checks local trust before following additional issuer certificates. The [documented server and client](native-services.md#serve-https-on-loopback) returned HTTP 200 and `hello GRAN` over loopback. These checks do not certify all public certificate chains or Windows TLS behavior.

The [server fixture](../tests/tls-server.mjs) passed on musl without Mbed Crypto or Mbed X.509. It requires TLS 1.3 with direct P-256 or a retry, TLS 1.2 streaming and multi-record uploads, rejection of unsupported TLS 1.2 suites and HTTP/2-only clients, HTTP/1.1 ALPN selection, rejection of missing or mismatched credentials, isolation of malformed clients, a five-second handshake timeout, eight concurrent Unicode uploads, a GRAN client streaming round trip, a 4 MiB slow reader with a second responsive connection, and a listener restart alongside SQLite. It also launches a standalone listener and checks its encrypted streaming route. The same suite passed on Windows x64. Earlier hosted C checks used the kernel digest provider. The current freestanding checks use GRAN hashing. Clean glibc and clean Windows installation trials remain outstanding.

The [SQL tests](../tests/sql.gran) cover a format 1 upgrade, rollback without rewriting the file, a three-table commit and reopen, the 32-table limit and rejection of a 33rd table, one-to-many inner joins, unmatched left joins, ambiguous columns, incompatible keys, duplicate table rejection, constraints, rollback on close, signed integers, rejected extra statements, stale snapshots, duplicate file keys and foreign database rejection. The same [service fixture](../tests/services.cjs) exercises the persistent REST API with both storage engines. The standalone installer test runs the ledger again after uninstall to verify the detached executable and data. The local Linux offline pair was tested with a private prefix containing a space and a temporary shell profile. Exact comparisons caught an extra blank line after uninstall. After correction, the Linux installers for both profiles passed checks with empty profiles, missing final newlines, multiple trailing newlines, repeated installation and later user edits. Both Linux packages reproduced the installed compiler byte-for-byte. After uninstall, the orders application reopened its database and the detached HTTP client reached the local dashboard. The full compiler also passed the HTTPS fixture when copied out of the kit. The archive signature fixture uses a disposable test key. It provides no release signature.

### Candidate rehearsal

The [standalone application suite](../tests/candidate-apps.mjs) passed with the Windows and Linux standalone kits from fresh working directories with empty tool paths. Orders survived a database reopen. Ledger retained both transactions. Pressroom served its embedded HTML and handled successful quotes, malformed JSON, out-of-range orders and missing routes.

On both systems, `node tests/install.mjs STANDALONE_KIT FULL_KIT` installed the first build, upgraded to the second, rejected an incorrect checksum without replacing the active compiler, restored the original bytes and uninstalled. Temporary profile storage kept user settings unchanged. This trial changed compiler profiles at the same version.

The [local rehearsal tool](../scripts/rehearse-release.mjs) takes a new output directory followed by full Windows, standalone Windows, full Linux and standalone Linux kit directories. It requires Node and Python. It packages the kits, compares embedded compiler digests, generates the offline installers and verifies detached Ed25519 signatures over each archive, installer and SHA-256 manifest. The disposable private key exists only during that run. Its public key cannot establish publisher identity. The four packages stay local pending publisher signing, independent review and release approval.

The [native comparison](../benchmarks/native/README.md) includes measurements, sources and a reproducible workload generator. The [migration guide](migration-1.md) describes application compatibility checks and recovery.

### Earlier checks before the networking changes

These results apply to local development binaries on Windows x64 and Alpine Linux x86-64 under WSL. The public beta.1 assets are different. Hosted CI for this revision, clean-machine trials, signature verification and release approval remain outstanding. See the [release criteria](stability.md) and [implementation details](internals/freestanding.md).

| Check | Observed result |
| --- | --- |
| Self-reproduction | The native compiler produced identical second and third generations with an empty tool PATH on both systems. An explicit `rebuild --from` against the trusted checkout matched too. The producer used the checked JavaScript seed. Each native compiler also built the other platform’s compiler from the checkout. Both cross-built compilers matched the corresponding native builds byte for byte. |
| Image inspection | The Windows compiler import list contained KERNEL32, ADVAPI32 and WINHTTP. Pressroom used WS2_32 in place of WINHTTP. The Linux compiler, counter and Pressroom had no dynamic section. The [import test](../tests/native-imports.mjs) originally built ten images and reads their PE import tables and ELF program headers directly. It limits SQLite imports to the database example and checks that the Windows worker and counter use only KERNEL32 and ADVAPI32. |
| Compiler and library | The final Linux compiler, standard library and project suites passed. The Windows standard library and project suites passed. The full Windows portable suite passed earlier in development and was blocked on the final run as described above. These cover malformed programs, UTF-8, JSON, CSV, bytes, loopback HTTP, lock drift, dependency cycles and failing tests. |
| Runtime isolation | The standalone suite rejected private memory operations, checked the SQLite binding, ignored stray runtime source and refused to overwrite an output. Suspended values survived 150,000 dictionary updates. Stream checks covered EOF, invalid data, stale handles and a 262,155-byte binary copy. |
| Services | Windows and Alpine Linux ran the [native service examples](native-services.md). Tests covered rollback, signed parameters, persistence across REST API restarts, RESP2, partial requests, cancellation, malformed upgrades, fragmented WebSocket text, ping/pong and concurrent streamed transfers. The Redis suite used its disposable loopback fixture. |
| Storage and workers | The counter persisted across two processes. Tests checked rollback, stale commits, Unicode, deleted and empty values, and invalid database files. Ordered output and input preservation passed for 12,000 elements with 1, 2, 4, 8, 16 and 32 workers. |
| Applications | Chrome exercised the Windows live dashboard and Pressroom API before the final Linux loader adjustment. Earlier beta.3-dev checks compared both cross-built Pricebook apps and tested Pressroom. The current freestanding suite builds both examples and checks that a detached Pricebook works without a compiler. |
| Dependency transfer | Both systems fetched a pinned public GRAN example with an empty tool PATH and returned HTTP 200 for a separate HTTPS request. Linux tested a disposable HTTPS peer, rejection of an untrusted certificate, an explicit local CA, POST and HTTP 201, redirects, oversize rejection, digest mismatch, offline re-use and changed cache data. |
| Installation | Windows PowerShell 5.1, PowerShell 7 and a Linux shell exercised offline installation with temporary PATH storage or a private profile. Upgrade, incorrect digest, removal and detached application tests passed. The final Windows distribution archive was withheld after the executable detection. The first Windows PowerShell run exposed early evaluation of the script directory. The corrected installer resolves the archive after parameter binding. |
| Hosted compatibility | Both platforms reproduced the hosted compiler and verified the hosted native kit, including negative inventory tests and isolated install checks. Earlier Linux sanitizer checks cover the hosted C implementation. They do not instrument the freestanding machine code. |

### Reproduce native checks

Use a fresh output directory in a trusted checkout with Node 24+. The harness uses Node to compare binaries and launch tests. Native rebuilds use their own embedded source. Run these commands on Linux. Keep public Windows distribution on hold pending review.

~~~sh
node scripts/bootstrap.mjs --js-only
node scripts/freestanding.mjs target/freestanding
node tests/freestanding.mjs target/freestanding
node tests/native-imports.mjs target/freestanding
node tests/async-network.mjs target/freestanding
node tests/crypto.mjs --interop
node tests/https.mjs target/freestanding
node tests/tls-server.mjs target/freestanding
node tests/doc-examples.mjs target/freestanding
node tests/install.mjs target/freestanding
node scripts/freestanding.mjs --standalone target/standalone
node tests/install.mjs target/standalone
node tests/doc-examples.mjs target/standalone
~~~

The [tutorial test](../tests/doc-examples.mjs) extracts the GRAN examples directly from the [first app guide](first-app.md). It checks boundary cases, the final executable and a deliberate test failure. Run `node scripts/audit-docs.mjs` to check local file links and section references.

On Linux, select only the freestanding driver inside a subshell. The [fixture](../tests/tls-fixture.cjs) creates a disposable certificate and key using the Node test harness. The Linux primitive suite uses a temporary copy of the runtime to force software AES-GCM. Use `--interop` to exercise both TLS versions through this path. The standalone profile supports TLS listeners, numeric outbound HTTP and offline package import. The SQLite tests require the OS engine. Use `readelf` from binutils for the optional inspection.

~~~sh
(
  set -e
  export GRAN_BARE_DRIVER="$PWD/target/freestanding/gran"
  node tests/portable.cjs
  node tests/standard.cjs
  node tests/projects.cjs
  node tests/services.cjs
  node tests/async.cjs
  node tests/redis.cjs
  node tests/packages.cjs
)
readelf -d target/freestanding/gran
~~~

For authorized Windows verification, use PowerShell and restore any previous override after testing. If GNU binutils is installed, use `objdump -p target/freestanding/gran.exe | Select-String 'DLL Name:'` for inspection.

~~~powershell
$previous = $env:GRAN_BARE_DRIVER
try {
    $env:GRAN_BARE_DRIVER = (Resolve-Path .\target\freestanding\gran.exe).Path
    foreach ($tls in 'https','tls-server','native-imports') {
        node "tests/$tls.mjs" target/freestanding
        if ($LASTEXITCODE) { throw "$tls failed" }
    }
    foreach ($suite in 'portable','standard','projects','services','async','redis','packages') {
        node "tests/$suite.cjs"
        if ($LASTEXITCODE) { throw "$suite failed" }
    }
} finally {
    $env:GRAN_BARE_DRIVER = $previous
}
~~~

Follow the [application instructions](freestanding.md#ship-an-application) to run Pricebook and Pressroom. To compare host output, build Pricebook once with `--linux-x64` and once with `--windows-x64` on each host. Compare hashes across hosts for each target separately. Copy each cross-built executable to its destination and run it with `tea 3`. On Linux restore execute permission after transfer if needed.

### Reproduce package transfer

Create a clean directory named `client`. Save the following as `client/gran.json` using UTF-8. Review the public tagged example and verify the digest independently before trusting the dependency.

~~~json
{
  "name": "client",
  "dependencies": {
    "rates": {
      "version": "0.1.0",
      "url": "https://raw.githubusercontent.com/anubhav-n-mishra/GRAN/v0.1.0-beta.1/examples/core_rates.gran",
      "sha256": "5b00183ac626b3a14a7d9f6940fdb26c5b51bf0534e296504b9615994809e899"
    }
  }
}
~~~

Save the following as `client/main.gran`.

~~~gran
fn main() {
    match rates::ratio(6.0, 3.0) {
        Ok(x) => { print(x); },
        Err(e) => { fail(e); }
    }
}
~~~

The full Linux compiler fetched and locked the tagged dependency above. The standalone compiler checked the project, printed `2` and rejected a modified cache with `checksum mismatch for rates`. A second run fetched and locked the project on Windows. The Linux standalone compiler ran the copied project offline, printed `2` and rejected the altered cache.

To reproduce the transfer in a Windows test environment, run `gran fetch client` on Windows with network access. Run `gran lock client` and inspect `client/gran.lock`. Copy the entire project, including the hidden `.gran/packages` directory, without converting line endings. Run `gran check client` followed by `gran run client` offline on Linux. Expect `2`. In a disposable copy append one newline to the cached file named after the digest. The next check should report `checksum mismatch for rates`. Discard the modified copy.

### What remains unverified

A private PATH store does not exercise a real Windows user registry, Explorer notification or shell policy. The Linux checks used musl. The glibc dynamic loader path, other kernels, containers and clean desktop installations still need separate verification. The single-executable profile needs further service work and independent runtime review. The following historical record belongs to the earlier hosted and compatibility paths.

## Earlier local 1.0 readiness review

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
