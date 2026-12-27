# GRAN without a C runtime

**Windows development build on hold.** Microsoft Defender quarantined a generated Windows test executable. Keep protections enabled and defer Windows use pending review. See the [Windows investigation](windows-investigation.md).

**1.0.0-testing.0** is an experimental freestanding compiler for [Windows, Linux and macOS on x64 and ARM64](native-host.md). The compiler is a single executable. It can rebuild itself, create a project, test it and emit another executable with no Node, Rust, Cargo, C compiler, assembler, linker or prepared runtime on the machine. Keep the included license and notices when sharing a kit.

The desktop kits use this profile. The published beta.1 downloads predate the six-target compiler. Verify the exact binary before running it. Local rehearsal signatures use a disposable key. Publisher authentication remains outstanding.

## Try the compiler

Run these commands in a fresh writable directory. They assume the compiler is on PATH. Otherwise use the absolute path to the executable. In PowerShell use `.\gran.exe` when it is in the current directory.

~~~sh
gran --version
gran init demo
gran check demo
gran test demo
gran build demo -o twice
./twice
~~~

Expect a version ending in `(freestanding)`, a passing math test and `42`. On Windows choose `-o twice.exe` and run `.\twice.exe`. Each output needs a new filename. To execute source without keeping the output, use `gran run demo`. The temporary directory must allow executable files. Only run code you trust.

## Exclude optional system libraries

Use the flag once per application, or build a compiler that enforces it on every native build, test and rebuild. Run these examples from a trusted checkout with the freestanding compiler on PATH.

~~~sh
gran build --standalone examples/portable_counter.gran -o counter
gran rebuild --standalone -o gran-local
./gran-local --version
./gran-local rebuild -o second
./gran-local build examples/portable_live.gran -o dashboard
~~~

The version ends in `(standalone)`. The two compiler files should be byte-identical. To rebuild using updated sources, the order is `gran rebuild --standalone --from . -o updated`. Keep a standard compiler if you need the full profile.

* Standalone Linux executables use kernel calls with no ELF interpreter or shared-library imports. Windows retains OS DLLs, including Winsock for socket applications. There is no GRAN C runtime, system SQLite or embedded TLS transport executable in this profile. The compiler still carries the GRAN source for rebuilding.
* Use [GRAN SQL](gran-sql.md) or `kv` for local persistence. Referencing `sqlite` fails at build time. Import packages from a local directory as described below.
* Use numeric IPv4 or bracketed IPv6 URLs for HTTP. Outbound hostnames and HTTPS return transport errors. Use [`https::listen`](native-services.md#serve-https-on-loopback) for an inbound TLS 1.3 or 1.2 listener. A URL computed at runtime cannot be rejected at compile time. There is no automatic fallback to unencrypted HTTP.
* Browser output still requires a browser. Standalone describes native dependencies, not a sandbox. Applications retain OS permissions and can still connect to the network.

## Build the standalone kit

From the checkout, run `node scripts/freestanding.mjs --standalone target/standalone`. It rebuilds three generations, verifies a source rebuild and includes the GRAN SQL ledger, two-table orders example and task API. Test installation in a private directory with `node tests/install.mjs target/standalone`. For a Linux application that needs no system SQLite or TLS library, ship the native output from this compiler. Keep persistent data separate from the installation.

## Import packages offline

Given an existing project with pinned HTTPS dependencies, prepare a directory containing `<sha256>.gran` for each dependency. The digest must match the lowercase SHA-256 in the reviewed manifest. A full compiler can prepare these files with `gran fetch PROJECT` on a connected host. Copy the contents of `PROJECT/.gran/packages` to the offline directory without editing the bytes.

~~~sh
gran fetch app --from ./verified-packages
gran lock app
gran test app
~~~

Both profiles verify every pin, use valid cache hits and import missing entries from the specified directory. A missing file, a link in place of a package or a mismatched digest fails. The command never falls back to a network request. From the project root use `gran fetch --from /absolute/package/directory`. Review changes to `gran.lock` before accepting them.

## Rebuild from one executable

Copy just the compiler to a new directory and change into it. On Linux run the following commands.

~~~sh
./gran rebuild -o second
./second rebuild -o third
cmp gran second
cmp second third
~~~

On Windows use PowerShell.

~~~powershell
.\gran.exe rebuild -o second.exe
.\second.exe rebuild -o third.exe
Get-FileHash gran.exe, second.exe, third.exe
~~~

The three digests should match. The comparison tools are optional. Rebuilding reads the compiler source and runtime modules embedded in the executable. A matching hash shows reproducibility and does not establish who built the first executable.

To compile changes, point the compiler at an explicitly trusted source tree of this revision or a compatible successor.

~~~sh
gran rebuild --from /path/to/GRAN -o updated
./updated rebuild -o reproduced
cmp updated reproduced
~~~

Use the repository root containing `selfhost/compiler.gran`. A source rebuild reads the entry, compiler modules, runtime, standard library and browser templates from this tree. Runtime source has privileged memory and OS access. Never pass an untrusted checkout to `--from`. Without this option, the freestanding compiler ignores `GRAN_HOME` and project files for runtime lookup. Normal application imports still read project files. Use `rebuild --from` when changing the runtime. A regular build of a source file uses the running compiler's runtime.

## Ship an application

From the directory containing the example files, use a compiler on PATH.

~~~sh
gran build examples/pricebook.gran --embed catalog examples/prices.csv -o pricebook
./pricebook tea 3
gran build --fullstack examples/pressroom -o pressroom
./pressroom 8080
~~~

Pricebook prints `Tea, green  $6.75` without reading the CSV at runtime. Open http://127.0.0.1:8080 to try Pressroom. Its server executable includes the browser client and CSS. The client runs JavaScript inside the browser. Stop the server with Ctrl+C. On Windows add `.exe` to executable names and run them with `.\`.

Use `gran build --linux-x64` or `gran build --windows-x64` to choose the target OS explicitly. The output may need execute permission after copying to Linux. A matching hosted compiler can opt in with `gran build --freestanding FILE.gran -o OUTPUT`. No automatic fallback links the C runtime when a feature is unsupported.

For a local database, live dashboard and REST API, follow [Native services in GRAN](native-services.md). SQLite uses the system database engine. The full Linux client helper calls libc for DNS. Native HTTPS listeners require neither dependency.

## What works and what remains

| Area | Freestanding behavior |
| --- | --- |
| Values | Checked Int, UInt and Byte arithmetic, F32 and F64, UTF-8 strings, dictionaries, lists, closures, records, options, results, generics and interfaces |
| Memory | Typed frame maps, traced task state, nonrecursive marking and size-class reuse within a 2 GiB virtual arena. Pages are reused and retained until exit. This is a capacity limit, not a promise of 2 GiB of usable application data. |
| Files | Command-line arguments, stdin, directory listings, UTF-8 and binary files, 64 stream handles, reads of up to 65,536 bytes per stream call |
| Projects | Local dependencies, format-1 locks, checksum verification, offline builds and native tests. Both targets use GRAN SHA-256. Linux uses `/proc` for directory resolution. |
| Package downloads | GRAN HTTP/1.1, TLS 1.3 or 1.2 and X.509 on both platforms. See [online and local CRLs](native-services.md#certificate-revocation). HTTPS requires trusted certificates. Redirects are disabled. Builds verify a local cache and run offline. |
| Scheduling | Cooperative tasks, timers, cancellation, channels and captured results. Arithmetic maps partition work across up to 32 Windows threads or Linux processes. |
| HTTP | Multiplexed loopback HTTP/1.1, async jobs, binary downloads, chunked responses, server-sent events and WebSocket text frames. Outbound plain IPv4 and IPv6 use OS sockets. Outbound hostnames and HTTPS use the Linux resolver helper or a Windows Winsock worker in the full profile. Both x64 profiles support [native HTTPS listeners](native-services.md#serve-https-on-loopback). Windows runtime checks passed locally. All binds are loopback only. |
| Storage | GRAN-only `sql` tables with joins and `kv` text snapshots, SQLite using the system engine, and a loopback Redis client. |
| Deployment | See [native services](native-services.md) for examples, OS prerequisites, protocol limits and the difference between a static Linux application and one that imports SQLite. |
| Development | Browser output is supported. C and Node output, debugging, editor services and the Tk bridge still use separate tooling. The legacy Rust preview supplies WASI and Cargo integration. |

## Verification from a checkout

The repository harness uses Node to orchestrate checks. A native end user only needs the executable. From a clean working tree, run the following on either x64 platform.

~~~sh
node scripts/bootstrap.mjs --js-only
node scripts/freestanding.mjs target/freestanding
node tests/freestanding.mjs target/freestanding
node tests/install.mjs target/freestanding
~~~

The packaging command accepts an existing compatible compiler as a second argument to replace the JavaScript seed as producer. It verifies three identical generations and compares them with an explicit checkout rebuild. The installation test stages a private PATH or profile, checks upgrade and failure behavior, removes the kit and runs the resulting applications. To repeat the compiler, standard library and project suites, set `GRAN_BARE_DRIVER` to the absolute executable path and run `node tests/portable.cjs`, `node tests/standard.cjs` and `node tests/projects.cjs`.

Before 1.0, review the new ABI, loader, allocator and parser, test on clean installations and real applications, resolve service parity and platform support, and complete hosted CI, signing, license review and release approval.
