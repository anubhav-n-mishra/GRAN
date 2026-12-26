# Hosted native GRAN on x86-64

This guide covers the direct compiler with a prepared `.grt` runtime. Keep that kit intact. For the single executable with a runtime written in GRAN, see [freestanding GRAN](freestanding.md). Both development profiles support the project, embedded asset and Pressroom examples below. Their networking and service support differs.

## Run the unpacked compiler

The [0.1 beta downloads](install.md) are unsigned. For a signed release, check its signature using a trusted checkout and the maintainer's independently authenticated public key before extraction. See the [release checks](stability.md#archive-authentication). The native examples below require no Node installation.

Choose the kit built for your OS and keep its directories together. In PowerShell, from the Windows kit root, run the following.

~~~powershell
.\gran.exe check examples\portable_language.gran
.\gran.exe run examples\portable_workers.gran
.\gran.exe build examples\portable_language.gran -o articles.exe
.\articles.exe
.\gran.exe build selfhost\compiler.gran -o rebuilt.exe
Get-FileHash gran.exe, rebuilt.exe
~~~

On Linux x86-64, from the kit root, use these commands.

~~~sh
./gran check examples/portable_language.gran
./gran run examples/portable_workers.gran
./gran build examples/portable_language.gran -o articles
./articles
./gran build selfhost/compiler.gran -o rebuilt
cmp gran rebuilt
~~~

The workers print 5, 17, 37 and 65. The article example prints `GRAN #42`. The rebuilt compiler should be byte-identical for the same sources and runtime. Choose unused output paths outside the kit for continued development. Use absolute paths to invoke the compiler from another directory. The direct compiler looks beside its executable for kit resources. Set `GRAN_HOME` to the absolute path of a trusted kit when moving the compiler separately, or when Linux has no mounted /proc. A detached compiler no longer searches the project directory for a missing runtime. A standalone program like articles does not need the compiler directory.

Save source and imported modules as valid UTF-8 without NUL bytes. Invalid text fails compilation even in comments. Project builds preserve input bytes so the compiler can diagnose malformed files.

The kit's native binary defaults to direct machine code. `check`, `build`, `build --native`, `run` and rebuilding the compiler work with no external compiler, assembler, linker, Rust, Cargo or Node on PATH. Running a source file uses a temporary executable. The operating system must allow executing the generated program. Use `build` in an executable directory if the temporary directory is mounted noexec.

## Build a standalone project

These commands use the **0.1.0-beta.4-dev** native kit from this checkout. For published beta.1 use the [installation guide](install.md). Run from a writable directory outside the kit with the native compiler on PATH.

~~~sh
gran init demo
gran check demo
gran test demo
gran build demo -o twice
./twice
~~~

On Windows use `gran build demo -o twice.exe` and `.\twice.exe`. The program prints `42`. Copy the output to a different directory or another machine running the same OS and architecture. The app does not search for your project, GRAN installation, Node, Rust or a C toolchain. Pick a fresh output path for every build. If a program uses files at runtime, ship those files or embed read-only text at compilation.

The [project manager](../selfhost/project.gran) runs inside the compiler. It shares the format-1 lockfile with the npm launcher. Read the [project guide](portable-development.md#18-create-a-locked-project) for local dependencies. The default native test runner executes one program per test in the project directory. Only run applications and tests you trust. Local project manifests and locks are limited to 1 MiB each and dependency traversal to 64 edges. This older hosted Linux runtime needs the AF_ALG SHA-256 provider for project hashing. The [freestanding runtime](freestanding.md) implements SHA-256 in GRAN.

### Include data in the executable

From the kit directory, build the [Pricebook app](../examples/pricebook.gran) with a [CSV catalog](../examples/prices.csv). Write the output somewhere outside the kit.

~~~sh
gran build examples/pricebook.gran --embed catalog examples/prices.csv -o ../pricebook
../pricebook tea 3
~~~

On Windows use `-o ..\pricebook.exe` and `..\pricebook.exe tea 3`. Expect `Tea, green  $6.75`. The compiler turns each explicit `--embed NAME FILE` into a function named `assets::NAME()` returning a string. Repeat the flag with different names. Files are resolved from the build working directory. Use valid UTF-8 text up to 1 MiB per file, without NUL or control characters other than tabs and line endings. The values are visible to anyone who has the binary. Never embed credentials. Rebuild to change the data.

The flag works with native builds and the server side of a full-stack app. It is unavailable with `--stdin`, the standalone browser target and the minimal ELF subset. Reserve the module name `assets` when embedding files. Use a database or a separate file in a writable directory for user changes.

### What to ship

| App | Runtime requirements |
| --- | --- |
| Pricebook or ordinary CLI | The executable and the matching operating system |
| Pressroom | One server executable and a browser for the user |
| SQLite app | A writable database path and either the SQLite-enabled Linux kit or system WinSQLite |
| Outbound HTTP requests | curl with a working trust store |
| Desktop bridge | The Tk host and its launcher |

Include the applicable runtime and third-party notices when redistributing a binary. Test it with clean user data on every supported OS.


## Build a full-stack app

~~~sh
./gran build --fullstack examples/pressroom -o pressroom
./pressroom 8080
~~~

On Windows use `.\gran.exe build --fullstack examples\pressroom -o pressroom.exe` and `.\pressroom.exe 8080`. Open http://127.0.0.1:8080 and submit 10 copies. Black ink costs $32. Select full color and submit 500 copies to see $2512. Press Ctrl+C to stop.

A full-stack directory supplies `shared.gran`, `client.gran`, `client.css` and `portable.gran`. The compiler checks the shared declarations with each entry, compiles the browser client, and provides the rendered page to the server through `clientPage() -> Str`. The server decides routing. Only trusted projects and stylesheets should be compiled. Shared declarations precede each entry in the combined diagnostic line numbers.

The example keeps the preview's shared types, validator and browser client. Its [portable server](../examples/pressroom/portable.gran) replaces the preview's Rust-specific entry. It validates submitted JSON independently. The browser helpers `ui::post(record,path,action)`, `ui::fetch(path,action)`, `ui::int(text)` and `ui::decode(model,text)` support records containing Int, Bool and string fields. Int travels as decimal text. Response decoding rejects missing, unexpected and incorrectly typed fields. The browser executes JavaScript. The server runs as a single native application.

## Bring in a pinned library

Use the native compiler from this checkout or the optional Node launcher. A dependency can be a relative directory, or an HTTPS URL to a single UTF-8 source file with an exact version and SHA-256 digest. Keep the dependency name equal to the module name. The following schematic entry requires a real source URL and its 64-character lowercase digest.

~~~json
{
  "name": "example",
  "dependencies": {
    "rates": {
      "version": "1.2.0",
      "url": "https://example.org/rates/1.2.0/lib.gran",
      "sha256": "<replace with the verified digest>"
    }
  }
}
~~~

1. Review the source, URL and digest from a trusted channel. The version is a manifest pin. The digest identifies the actual bytes.
2. Run `gran fetch demo`. Only this command downloads sources. It also visits local manifests transitively. An absent or invalid cache entry prevents offline compilation.
3. Run `gran lock demo` and review the resulting `gran.lock` before committing it. Use `rates::total()` for a library exporting total.
4. Run `gran check demo` and `gran test demo`. Builds recheck the cached bytes. Copy `.gran/packages` with the project for offline use on a fresh computer.

Both `.gran` and `.gran/packages` must be real directories. The resolver rejects symbolic links and directory junctions at those locations. It verifies package contents before writing the cache.

The fetcher rejects credentials, redirects, query strings, non-HTTPS schemes, invalid UTF-8, NUL, files over 1 MiB and transfers exceeding 15 seconds. The native compiler uses curl and its trust store. The npm launcher uses Node fetch. Builds after a successful fetch need neither a network connection nor curl unless the application itself uses HTTP. A corrupt cache fails closed. Remove the offending cache file only after inspecting the mismatch and run fetch again. There is no registry, automatic version selection, archive extraction or package install hook. Source has the privileges of the executing app.

## How direct builds work

[The compiler](../selfhost/compiler.gran) checks declarations, signatures, bindings and expressions. [Machine emission](../selfhost/machine.gran) assigns typed frame slots, emits x64 instructions and records unresolved references. [The image writer](../selfhost/image.gran) resolves branches and calls, then writes a PE32+ or ELF64 executable with a prepared runtime. Windows uses register adapters to the Microsoft x64 ABI. The runtime uses the same checked integer and floating-point primitives as the C target. It traces records, collections and task frames. Await saves a typed frame and resumes it at a compiler-generated continuation.

The runtime includes C code and platform libraries. Preparing it from source requires a toolchain once per platform. A trusted prebuilt runtime is a bootstrap input. Generated programs do not compile C. The default Node seed and original C-built compiler retain their previous behavior. Select `--windows-x64` or `--linux-x64` explicitly with those drivers. Both need the matching runtime descriptor in `target/portable`. The older `--elf-x64-linux` target is a separate minimal runtime-free integer target. The optional `--asm-x64-linux` output is for inspection and comparison with GNU tools.

The current ABI supports up to six parameters and 4096 frame slots per function, including temporaries. The limits produce diagnostics. Direct binaries target x86-64. The Linux output uses a fixed load address and requires Linux AF_ALG support for WebSocket handshakes. Windows uses system cryptography and WinSQLite. HTTP clients still invoke curl. Desktop apps use a separate Tk host. The optional JavaScript launcher, LSP, debugger, TLS gateway and automated test harness use Node. Native project commands and self-compilation work without it. The preview remains necessary for WASI, Rust interop, Cargo packages and unported legacy syntax. The [migration guide](portable-development.md#24-migrate-and-verify) describes comparing existing code.

## Prepare a local candidate from source

Use a reviewed, clean checkout and Node 24+. Run `node scripts/bootstrap.mjs --js-only` first. For Windows use MinGW-w64 GCC, binutils and `node scripts/windows-host.mjs`. For Linux install a static C toolchain with GCC and binutils. Run `GRAN_SQLITE_OBJECT="$(gcc -print-file-name=libsqlite3.a)" sh scripts/native-host.sh` with a compatible static SQLite library, or set that variable to a compiled SQLite object. Omitting the variable produces a smaller runtime without SQLite. Rebuild the runtime when its sources, ABI or dependencies change.

~~~sh
node scripts/independent.mjs
node tests/portable.cjs --direct
node tests/standard.cjs --direct
node tests/services.cjs --direct
node tests/async.cjs --direct
node tests/redis.cjs --direct
node tests/projects.cjs --direct
node tests/packages.cjs
# On Linux with curl
node tests/packages.cjs --direct
node scripts/bundle.mjs dist/native --direct
node scripts/verify-kit.mjs dist/native --integrity-only
node tests/kit.mjs dist/native
node tests/install.mjs dist/native
node scripts/verify-kit.mjs dist/native
~~~

Verify a freshly extracted copy before creating any extra files inside it. The verifier checks the complete file list, file types and hashes. The integrity-only command stops before executing bundled code. Full verification runs the compiler and tests in temporary locations without replacing the bundled JS compiler. Use the matching version of the verifier with older kits.

Each direct kit carries a build record beside the runtime at `target/portable/<platform>.grt.json`. Inspect the toolchain versions, target, SQLite selection and input hashes. The packager and build record use LF line endings for text sources. Runtime descriptors, binary objects and downloaded dependency pins use exact bytes. If the source files or runtime no longer match, rebuild the host, repeat the three-generation test and create a fresh kit. This record is a build aid. A complete third-party notice and link review still needs the exact distribution toolchain.

The package test creates a disposable TLS identity with the Node test harness. The services test requires a SQLite-enabled runtime. The independent test rebuilds three generations in a temporary directory with an empty tool PATH, reproduces the JS seed and checks failures and output preservation. The kit verifier compares file digests, recompiles outside the kit and checks example output. Always verify the publisher and archive separately before executing a kit. The included manifest alone establishes no publisher identity.

Keep the previous trusted directory intact when testing upgrades. Extract each new candidate separately, run its verification and smoke tests, then switch the launcher path. To roll back, restore the previous launcher path and verify the previous compiler and applications. Back up user data separately. The engineering checks do not provide independent user trials, third-party license review, artifact signatures, hosted CI evidence or approval for a stable release.
