# How the freestanding compiler builds itself

The [operator guide](../freestanding.md) covers the commands and supported features. This note describes the private x86-64 and AArch64 implementations in 1.0.0-testing.0. Internal layouts and runtime names may change between builds. Rebuild the whole application when updating the runtime.

## From source to process entry

1. [compiler.gran](../../selfhost/compiler.gran) resolves command options, reads the application and its imports, checks declarations and types and selects an image target. [project.gran](../../selfhost/project.gran) resolves project manifests, packages, locks and test entries.
2. [machine.gran](../../selfhost/machine.gran) assigns typed slots to values and emits x86-64 instructions or selects [ARM64 lowering](../../selfhost/arm.gran). [image.gran](../../selfhost/image.gran) records labels, literal addresses, branches and unresolved calls. An application can reference runtime symbols before their addresses are known.
3. [freestanding.gran](../../selfhost/freestanding.gran) creates a separate compiler table with raw mode enabled, binds the private primitives and compiles the runtime using the same lexer, declaration scanner, type checker and machine emitter. A runtime definition named `rt_printStr` supplies the application symbol `gran_printStr`. Private functions have a separate namespace. An ordinary program calling `load(0)` must fail to compile.
4. The linker chooses one OS adapter. Streams, sockets, database imports and the platform HTTPS provider are selected by feature flags. It fixes references in both instruction streams and writes a PE32+, ELF64 or Mach-O file directly. A missing runtime operation produces a diagnostic. No external linker or fallback runtime is selected.
5. Entry saves the initial stack, aligns it, reserves the arena and puts its base in `r15` on x64 or `x28` on ARM64. Setup reads arguments. The process calls `main`, drains scheduled tasks through `dispatch` and exits through the platform adapter.

### ARM64 and macOS

The ARM64 emitter passes up to six arguments in `x0` through `x5` and returns GRAN values in `x9`. Calls into platform APIs convert their results from `x0`. Stack frames keep `sp` aligned to 16 bytes and preserve the frame pointer and return address. Relative branches have a signed 26-bit displacement in instruction units. The linker rejects misaligned and out-of-range destinations. Code skips inline data and resumes on an instruction boundary.

[The Mach-O writer](../../selfhost/macho.gran) builds separate text, writable import and link-edit segments. It records non-lazy dyld bindings to system APIs and creates an ad hoc CodeDirectory with SHA-256 hashes of 4 KiB pages. The signature carries no developer identity. [Darwin adapters](../../selfhost/bare/darwin.gran) handle filesystem calls, processes, clocks and OS error codes. [Socket adapters](../../selfhost/bare/darwin_socket.gran) account for BSD address layouts and nonblocking flags.

The sections below describing x86 registers, Linux syscalls and Windows imports are platform-specific.

### What goes inside the compiler

The `resources` function in the linker lists the compiler, standard library and private runtime sources for all desktop targets. A compiler rebuild also includes four text templates for emitting JavaScript into browser applications. These are data during native compilation. A normal application without the compiler resource operation omits the source bundle. Explicit `--embed` assets and the Pressroom client page are application data and are readable from the output.

A freestanding `rebuild` uses the embedded source bundle by default. A maintainer can select a trusted checkout with `rebuild --from ROOT`. That operation can change privileged code in the output. Use a revision compatible with the producer's parser and resource list. New syntax may need an intermediate compiler. Never use a project directory as an implicit source of runtime code. The tests plant misleading files in the working directory and set `GRAN_HOME` to a nonexistent kit.

The first executable must come from somewhere. A compatible native producer can build the next one. For an initial checkout the optional JavaScript seed and Node can produce stage one. Native stages two and three should exactly match stage one on the same target. An explicit checkout rebuild checks that the embedded source agrees with the checkout. Reproduction alone cannot authenticate an untrusted producer.

## Runtime map

| Source under `selfhost/bare` | Responsibility |
| --- | --- |
| [core.gran](../../selfhost/bare/core.gran) | State, memory, tracing, UTF-8, strings, builders, tables, lists, records, argument and file helpers |
| [numeric.gran](../../selfhost/bare/numeric.gran) | Decimal parsing and printing without a C math or formatting library |
| [tasks.gran](../../selfhost/bare/tasks.gran) | Suspended frames, dependencies, timers, cancellation and dispatch |
| [streams.gran](../../selfhost/bare/streams.gran) | File handles, lookahead, EOF, line and binary reads, writes and close |
| [linux.gran](../../selfhost/bare/linux.gran) and [windows.gran](../../selfhost/bare/windows.gran) | OS memory, paths, files, directory entries, clocks, process control and digest providers |
| [windows_fetch.gran](../../selfhost/bare/windows_fetch.gran) | Winsock client, DER root store, isolated job, package download and bounded handoff |
| [http.gran](../../selfhost/bare/http.gran) | Direct socket setup, listener binding and client dispatch |
| [wire_http.gran](../../selfhost/bare/wire_http.gran) | URL validation, HTTP serialization, header parsing, informational responses and incremental body decoding shared with the Linux TLS helper |
| [linux_socket.gran](../../selfhost/bare/linux_socket.gran) and [windows_socket.gran](../../selfhost/bare/windows_socket.gran) | Socket creation, readiness, transfer and close |
| [linux_async.gran](../../selfhost/bare/linux_async.gran) | Per-job transport process, nonblocking pipe reads, child reaping and cleanup |
| [windows_async.gran](../../selfhost/bare/windows_async.gran) | Cancellation and deferred Winsock worker cleanup |
| [offline.gran](../../selfhost/bare/offline.gran) | Reject provider-dependent URLs when compiling without a DNS/TLS provider |
| [connections.gran](../../selfhost/bare/connections.gran) | Shared connection records, async jobs, bounded incremental response decoding and cancellation |
| [channels.gran](../../selfhost/bare/channels.gran) | Listener polling, HTTP chunk framing, WebSocket upgrades, messages and control frames |
| [redis.gran](../../selfhost/bare/redis.gran) | Loopback RESP2 client |
| [database.gran](../../selfhost/bare/database.gran) | SQLite statement preparation, binding, row limits and transaction calls |
| [linux_fetch.gran](../../selfhost/bare/linux_fetch.gran) and [linux_transport.gran](../../selfhost/bare/linux_transport.gran) | Embedded GRAN HTTP client, DNS resolution, size limits and cleanup |
| [tls.gran](../../selfhost/bare/tls.gran) and [tls_server.gran](../../selfhost/bare/tls_server.gran) | TLS 1.3 and 1.2 key schedules, record layer, handshake parser and nonblocking response queue |
| [tls_client.gran](../../selfhost/bare/tls_client.gran) | ClientHello, certificate checks, transcript verification and client Finished |
| [hashes.gran](../../selfhost/bare/hashes.gran) | SHA-256 for package checksums, SHA-2 for TLS, SHA-1 for WebSocket upgrades |
| [aes.gran](../../selfhost/bare/aes.gran) | AES-128 key expansion, counter mode and GHASH |
| [limbs.gran](../../selfhost/bare/limbs.gran) and [curves.gran](../../selfhost/bare/curves.gran) | Multiword arithmetic, P-256 agreement and ECDSA signature checks |
| [rsa.gran](../../selfhost/bare/rsa.gran) and [tls_sign.gran](../../selfhost/bare/tls_sign.gran) | RSA signature verification and server-only signing |
| [x509.gran](../../selfhost/bare/x509.gran) | Certificate path, reference identity and signed direct CRL checks |
| [plain.gran](../../selfhost/bare/plain.gran) | Socket adapter for applications without an HTTPS listener |

The [GRAN key-value store](../../selfhost/std/kv.gran) operates through ordinary file and JSON operations. It has no database engine import.

## Calling convention and executable format

The internal convention passes the first six word arguments in `rdi`, `rsi`, `rdx`, `rcx`, `r8` and `r9`. The result is in `rax`. Floating values travel as bits. SSE2 instructions handle arithmetic, with explicit narrowing and widening for F32. The numeric runtime scales decimal digits and rounds ties to even. Integer operations include overflow and zero-divisor checks. The signed minimum divided by minus one is checked before hardware division.

Raw runtime code can represent a pointer as an `Int`. Operations such as `octet`, `load`, `store` and `copy` compile into machine instructions. The compiler cannot check their memory bounds. Validate lengths and offsets before accessing memory. Only trusted runtime source gets these bindings.

* Linux uses a position-independent ELF image, a non-executable stack and direct kernel calls. Argument four for a syscall moves to `r10`. Ordinary executables and the compiler use no dynamic loader or libc. SQLite applications and the optional outbound DNS helper use a separate dynamic image layout. A Linux HTTPS listener alone has no dynamic section. Project path resolution uses `/proc/self/fd`. GRAN hashes package contents directly.
* Windows uses a PE image with RIP-relative references. The linker generates import tables and adapters for the Microsoft x64 calling convention. The full compiler and full outbound clients use KERNEL32, Winsock, BCrypt for entropy and Crypt32 for root certificates. A TLS listener also uses WS2_32 and `BCryptGenRandom` for OS entropy. SQLite applications import winsqlite3.dll. Loopback applications such as Pressroom use WS2_32. These are Windows components. An x64 CPU and the corresponding OS remain required.

## Optional Linux library calls

The linker emits an ELF interpreter, separate executable and writable segments, dynamic string and symbol tables, eager relocations and import slots only for images requiring a shared library. SQLite programs import `libsqlite3.so.0`. The client helper imports only libc for `getaddrinfo` and `freeaddrinfo`. The emitted default names glibc. A musl-only environment selects the musl interpreter and libc name when extracting the helper. The client uses the system resolver and blocking sockets in an isolated helper. The HTTP decoder can hand a borrowed byte span directly to the pipe before the next read. Direct clients copy each segment into a managed value. The full Linux compiler and applications using the client modules embed the helper as data. A standalone compiler retains the GRAN sources but emits no helper executable. The compiler’s `gran/profile` resource carries this choice into application builds, project tests and subsequent rebuilds. An online transfer uses a private directory under `/tmp`, starts the helper directly, waits for its status and removes its files. Compiler self-rebuilds and cache hits never execute this helper. The embedded transport uses a fixed-size interpreter field. The caller selects the destination loader at request time. For SQLite programs the loader is chosen at build time. Windows cross-builds select glibc. A native musl-only host selects musl.

### HTTPS peer lifecycle

The protocol code implements restricted [TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446) and [TLS 1.2](https://www.rfc-editor.org/rfc/rfc5246) profiles. It is experimental and has not undergone independent security review. The wire format, extension parsing, transcript, HMAC/HKDF, Finished messages, directional traffic secrets, record counters and HTTP integration are GRAN code. There is no TLS session API in the native listener or either full client.

1. Load a bounded PEM chain and unencrypted PKCS#8 RSA key. Sign a test digest and verify it against the leaf public key before binding. The managed listener identity at state offset 600 is a GC root. Detach all sessions before releasing the signing context.
2. Mode 10 owns a traced session at connection offset 152. A five-second monotonic deadline covers the handshake. Stage 0 accepts a ClientHello. Stage 1 is an optional single HelloRetryRequest for P-256. The transcript replaces the first hello with its message hash. Stage 2 checks the peer Finished before handing a request to HTTP mode 1. Client applications use stage 3 to discard authenticated session tickets.
3. Exchange fresh P-256 shares. Derive directional keys and IVs for AES-128-GCM using SHA-256. The client verifies the certificate chain, reference identity, key usage, CertificateVerify and server Finished before sending HTTP. Server authentication uses RSA-PSS with SHA-256. The full client also accepts ECDSA P-256 with SHA-256.
4. Read the five-byte header and at most 16,640 ciphertext bytes. Authenticate the header as additional data and reject decryption failures before dispatching plaintext. Handshake messages can cross record boundaries. A single message may occupy at most 128 KiB including its header. Compare Finished data over all bytes. Replace handshake traffic keys with application keys only at the correct transcript boundary.
5. Keep one sealed record and its send offset until the socket consumes it. The queued plaintext length at connection offset 160 advances the HTTP queue once, even when another chunk has been appended. Send at most 16 KiB of application data per record. Terminate before 2²³ records under one traffic key. Attempt a close notification on normal shutdown. An unexpected EOF cannot delimit a successful TLS body.

The steps above describe TLS 1.3. TLS 1.2 uses a separate full handshake when the peer supports only the older version. The server adds the RFC 8446 downgrade marker and a dual-version client rejects that marker on a 1.2 connection. The client authenticates the signed ECDHE parameters and both random values. The server waits for the client share at stage 4, the protected Finished at stage 5 and the final output drain at stage 6. Both sides require [extended master secret](https://www.rfc-editor.org/rfc/rfc7627) and secure renegotiation signaling. Renegotiation itself is disabled.

TLS 1.2 uses the [ECDHE AES-GCM suites](https://www.rfc-editor.org/rfc/rfc5289) with SHA-256. The PRF uses the transcript hash through ClientKeyExchange. The two directions keep separate 16-byte keys, four-byte fixed IVs and record sequences. The explicit eight-byte nonce follows the record header. The authenticated data contains the sequence, content type, version and plaintext length. A ChangeCipherSpec at the wrong boundary or an invalid Finished aborts the handshake.

### Online revocation lifecycle

The verifier retains the selected path including its anchor. Both protocol versions call `onlineStatus` after server authentication and before the HTTP payload. It preflights all distribution points against `GRAN_CRL_ORIGINS`, then checks the signed DER lists using the same issuer and serial checks as local PEM lists. See [RFC 5280](https://www.rfc-editor.org/rfc/rfc5280.html#section-4.2.1.13) and the [configuration limits](../native-services.md#automatic-online-checks). Linux uses a separate socket in the same transfer process. Windows records the auxiliary handle at job offset 72 so worker disposal can release it after an early exit.

### Cryptographic operations

The private runtime uses compiler intrinsics for fixed-width arithmetic, rotations, byte order, carry, borrow and multiplication. Checked user arithmetic is unchanged. The same GRAN sources run on both x64 server targets. Linux obtains random bytes with `getrandom` and Windows uses `BCryptGenRandom`. The record layer checks CPU features before issuing AES and carryless multiply instructions. Both clients validate certificates in GRAN. They read local trust roots and optionally enforce [signed revocation lists](../native-services.md#certificate-revocation).

* [SHA-2](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) covers SHA-256, SHA-384 and SHA-512. SHA-1 is limited to the WebSocket opening digest.
* The [AES](https://csrc.nist.gov/pubs/fips/197/final) implementation uses AES-NI for individual rounds when both AES and carryless multiplication are present. The software path computes the S-box in eight byte lanes with field arithmetic and no secret-indexed tables. It uses fixed-iteration polynomial products and shift/XOR reduction for GHASH. GRAN constructs the counter blocks and computes [GCM authentication](https://csrc.nist.gov/pubs/sp/800/38/d/final) over the TLS header, ciphertext and lengths. The profile uses a 12-byte nonce and a 16-byte tag.
* P-256 provides ephemeral key agreement. The verifier checks uncompressed peer points against the selected curve. P-384 is available for issuer signatures. RSA private operations blind the two CRT exponents with fresh randomness and check the recombined signature through the public operation before returning it. [RSA-PSS](https://www.rfc-editor.org/rfc/rfc8017) uses a 32-byte salt for CertificateVerify.
* The verifier checks an ordered chain against locally configured anchors. A matching issuer name selects candidates for full signature and policy verification. A verified local path takes precedence over additional peer-supplied cross-certificates. The verifier implements a limited [X.509 path profile](https://www.rfc-editor.org/rfc/rfc5280.html) and matches [service identities](https://datatracker.ietf.org/doc/html/rfc9525) using SANs. See the [accepted inputs and limitations](../native-services.md#certificate-validation). It does not implement the complete Web PKI.

Review the [compatibility limits](../native-services.md#compatibility-and-diagnostics) before deployment. Known limits include partial alert handling, no KeyUpdate and no guarantee of erasure of all temporary managed copies. The implementation clears retired traffic keys, selected intermediate buffers and the decoded key input. No claim of constant-time execution or formal protocol validation is made.

## Memory and safe points

Windows executables reserve 16 MiB of stack and initially commit 64 KiB. The generated prologue touches each 4 KiB page of a large frame in descending address order so the guard page can move. The compiler keeps up to four mutable `Int` locals in callee-saved registers in synchronous managed functions. The function saves and restores these registers around its body. References remain in traced slots. Suspended functions keep their locals in the resumable frame.

Checked integer operations branch to the overflow handler. Short, single-argument integer expressions can be inlined after the argument has been evaluated. For positive immediate divisors through 2,147,483,647, signed remainder uses a mask with sign correction or a reciprocal multiply with truncation toward zero. Variable divisors retain the runtime checks. The [native regression suite](../../tests/freestanding.mjs) compares results with JavaScript BigInt at signed boundaries.

An immutable string in a direct `while i < bytes(s)` guard can reuse its length in the loop. Byte access still checks both bounds. File reads use the regular file size as an allocation hint up to 64 MiB within the read limit and keep reading through EOF. They read directly into available capacity in chunks up to 1 MiB and use a temporary buffer when the length is unknown or the file grows. The validator skips runs of 16 positive ASCII bytes with SSE2 and checks NUL and multibyte sequences on the scalar path.

The native standard `lists::sorted` sorts a copy. Below 4,096 integers it uses insertion sort for runs of at most 16 and reuses one half-length buffer for merges. Larger inputs use a stable least-significant-byte radix sort with 256 counters and one full-length scratch buffer. The most significant byte starts at bucket 128 so negative values precede nonnegative values. Uniform digits need no redistribution. The input and any aliases remain unchanged. See the [application comparison](../../benchmarks/native/README.md) for time and memory measurements.

The runtime reserves a 2 GiB virtual arena. The first 4 KiB hold process state, free-list heads and stream records. Heap storage grows in 64 KiB increments. A block has four eight-byte header fields followed by the payload. The fields store total size, trace kind, mark or free-list link, and length. Blocks use powers of two from 64 bytes through 64 KiB. Larger requests round up to a multiple of 64 KiB. The allocator searches the corresponding power-of-two bin for a block large enough and retains its full extent so the next sweep reaches the correct header. Large contiguous requests can fail before the arena is full. Freed blocks are reused by size class. The arena stays reserved until process exit. When sweeping a block of at least 128 KiB, the runtime asks the OS to discard full interior pages. It keeps the header and pages shared with other blocks. Windows recommits the interior on reuse. Linux faults pages back in on demand. Large list buffers grow by about a quarter above 65,536 elements, rounded up to fit the allocation unit. Appending still returns a new header and detaches the backing buffer when extending an older prefix.

An application frame stores a type map at `rbp - 8` and values from `rbp - 16` downward. Entry clears non-argument slots before making the frame visible to the collector. The map marks scalar slots with `i`. Keep every live managed reference in a traced slot or object as a base pointer across a safe point. Interior pointers and raw runtime locals are invisible to the collector.

Allocation charges a budget. Frame entry and generated loop checks give the collector a chance to run. A collection traces arguments, active application frames, the scheduler and the saved slots and results of suspended tasks. It follows a nonrecursive worklist, sweeps unmarked blocks into the free lists and resets the budget to 512 KiB plus half the live block bytes. Raw functions must finish or explicitly protect their roots before reentering managed code. Keep the stress test for a suspended task with live text, lists, dictionaries and records when changing layouts.

## I/O and concurrency limits

* The scheduler holds up to 1,024 active tasks. Timers accept 0 through 86,400,000 ms. A CPU-bound loop without a yield can delay other jobs. Local file operations, synchronous requests and explicit blocking waits can also delay them. Parallel maps reserve one range per worker. Linux child processes write into a shared mapping. Windows creates threads through an ABI adapter. The caller works on the final range and joins the others before exposing the result. Callbacks must stay allocation-free.
* There are 64 stream slots. Use 1 through 65,536 bytes per binary read and at most 65,536 per write. Close streams on success and error. Reusing an old handle after close is an error.
* Listeners bind only to IPv4 loopback. Outbound IPv4 and IPv6 HTTP use direct sockets. The URL parser expands hexadecimal IPv6 groups into a 28-byte address using the target family. Only bracketed IPv6 is accepted. A rotating scan shares 64 slots across requests, streaming responses, WebSockets, jobs and downloads. The registry at state offset 512 roots the connection records. Each retains its receive buffer, metadata, fragment builder, pending write at offset 120 and optional transport job at offset 144. The slot address at offset 112 is an interior pointer and must remain untraced. Limit headers to 32 KiB and incoming requests to 64 KiB. The buffered client accepts 8 MiB. Binary downloads yield at most 16 KiB per read. See [service limits](../native-services.md).
* Direct connects use nonblocking sockets. Poll for write readiness and check `SO_ERROR` before sending. Each flush attempts at most 64 KiB for plain sockets and 16 KiB for TLS. The scheduler caps idle sleeps at 2 ms while output is pending. HTTP replies and close frames can remain queued after the user call returns. An explicit server stop closes pending server sockets. Keep polling to finish queued writes. Completed writes renew a final response’s five-second idle timer up to an absolute 30 seconds from enqueue.
* For DNS or HTTPS, Linux streams a three-byte decimal status followed by raw data through a private pipe. EOF is successful only when the child exits successfully. Package downloads use a separate size-limited path. Windows uses one 16 KiB buffer per worker. The scheduler keeps the transport record rooted until the thread has exited, including after cancellation. A Windows worker has its own virtual arena. The entry adapter sets `r15` from job offset 40. The worker allocates only in this arena and exits its own thread on failure. The scheduler owns socket closure, thread handle cleanup and virtual memory release. State offset 616 roots a cancelled package request until a subsequent fetch can collect it. The Windows tests exercise concurrent transfers and cancellation.
* Pinned packages live in `.gran/packages/<sha256>.gran` relative to the project. Windows uses the Winsock worker and Linux uses the embedded helper for a missing package. Review `gran.lock` after `gran lock PROJECT`. Normal builds check cached bytes without a download. `fetch --from` reads missing packages by digest from the specified directory and uses the same verification path as a remote fetch.

## Changing a runtime operation

1. Define the public signature, result and failure behavior in the frontend or a standard library wrapper. Keep OS details private.
2. Emit the operation from the machine backend. Implement its `rt_` entry and any OS adapters. If it needs optional code, add the feature gate during linking. Check the unavailable case explicitly.
3. For new files update the linker resource list and [kit inventory](../../scripts/kit-files.mjs). Update trace kinds and saved-frame handling for any new managed references.
4. Add a positive test and an invalid-input test. Exercise allocation across a loop and a suspension if the value is managed. Test the hosted backend separately when behavior is shared.
5. Rebuild from a trusted tree. If compiler source changes affect the generated seed, regenerate it with `node scripts/bootstrap.mjs --js-only --refresh` and verify a clean second build. Follow the [verification steps](../freestanding.md#verification-from-a-checkout) on both OS targets. Recheck embedded browser output when changing templates.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `--version` lacks `(freestanding)` or `(standalone)` | Locate every `gran` with `Get-Command gran -All` or `type -a gran`. Run the intended binary by absolute path. |
| `cannot create` | Use a fresh output name and a writable parent. Rebuild never replaces the running compiler. |
| `unsupported freestanding runtime operation` | Identify the imported service. Check the feature flags, platform adapter and matching runtime resource inventory. |
| `HTTPS request failed` | Check provider availability and trusted certificates or copy a verified cache. Recheck the pin and the lock before building. |
| `cannot resolve path through /proc` | Check whether the Linux container exposes procfs and permits directory resolution. |
| `runtime heap exhausted` | Bound live collections and process input in chunks. Retain the smallest reproducer if memory keeps growing with a bounded live set. |
| A build succeeds but execution is denied | Check target OS, executable permission, no-exec mounts and application control policy. Use an approved execution directory. |
| Compiler hashes differ | Confirm the same target, source revision, producer and line endings. Compare a default rebuild against an explicit source rebuild before distributing anything. |
