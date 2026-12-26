# Building applications with self-hosted GRAN

The commands below use the hosted toolchain. [Freestanding GRAN](freestanding.md) also supports native projects, tests, embedded assets and local full-stack builds. Check its feature table before depending on a server, desktop or worker API.

Use Node 24 or later for the full set of examples. In these commands `gran` means `sh gran.sh` on Unix or `.\gran.cmd` on Windows, run from the checkout or kit root. An installed preview binary has different commands. For standalone native programs install GCC or Clang with a C11 toolchain, including binutils and system headers. See [bootstrap instructions](selfhost.md) for supported hosts.

For native binaries that can rebuild themselves without installed development tools, see [independent native GRAN](independent.md). That guide also covers full-stack builds and pinned HTTPS libraries.

## 17. Model data

Run `gran run examples/portable_language.gran`. The [article example](../examples/portable_language.gran) filters out drafts, collects the remaining titles and prints `GRAN #42`.

```gran
enum State { Draft, Published }
struct Article { title: Str, state: State }

fn title(item: Article) -> Option<Str> {
    match item.state {
        State::Draft => { return None; },
        State::Published => { return Some(item.title); }
    }
}

fn main() {
    let articles = [Article("GRAN", State::Published)];
    let offset = 2;
    let add = |n: Int| n + offset;
    let issue = add(40);
    match title(articles[0]) {
        Some(name) => { print(f"{name} #{issue}"); },
        None => { print("Draft"); }
    }
}
```

- Enums have named, fieldless variants. Qualify each variant and cover every case or provide a final `_` arm. Use `Option<T>` for absence and [Result](selfhost.md) for errors. Give `None` a return type or a binding such as `let missing: Option<Int> = None;`.
- A list is homogeneous. Use `var titles: List<Str> = [];` when there is no first element to infer from. Assign the result of `append` to keep it. Indexing is zero based. An invalid index terminates the program. Lists of records and nested lists work. The algorithm library still specializes many operations for integers.
- `IntFn` takes one integer and returns one integer. Captures are snapshots, even of mutable locals. Its body supports integer arithmetic. Calls and nested closures are rejected. Interpolation accepts named `Str`, `Int` and `Bool` variables. Bind expressions first.

## 18. Create a locked project

```sh
gran init demo
gran check demo
gran run demo
gran test demo
gran test demo --native
gran build demo --native -o demo-app
```

The [native kit](independent.md#build-a-standalone-project) from this checkout runs these commands directly without Node. Use an `.exe` output name on Windows. The generated app doubles 21. Each `tests/*.gran` file supplies a separate `fn main()` and can import root modules. Use `fail("reason")` to fail a test. The runner uses a fresh executable per case, runs it in the project directory with a 30-second limit, continues after nonzero test exits, stops on compiler errors and returns nonzero for an empty or failing suite. Only run trusted code. Programs have normal host file access.

For a dependency, create a sibling directory `rates` containing `gran.json` with `{"name":"rates"}` and a `lib.gran` defining `fn total() -> Int { return 42; }`. Set the app's manifest to the following.

```json
{"name":"demo","dependencies":{"rates":"../rates"}}
```

Use `fn main() { print(rates::total()); }` in `demo/main.gran`. Run `gran lock demo`, review and commit `demo/gran.lock`, then run `gran run demo`. Dependencies are registered automatically. Use `mod math;` for the app's own sibling files.

The resolver follows relative directories transitively, checks names and cycles, and hashes the manifest bytes plus every top-level library `.gran` file. App source edits do not invalidate the lock. Line-ending changes in hashed files do. Review a dependency change before regenerating the lock. Libraries export one `lib.gran` each into a flat module namespace. Keep names unique and reserve `main` for the entry. There is no remote registry, install script or version solver.

A library may instead use a [pinned HTTPS source](independent.md#bring-in-a-pinned-library). Run `gran fetch` explicitly before locking. Builds only read verified local files.

## 19. Launch a native window

Install Tk with `wish` on PATH or set `GRAN_WISH` to its executable. From a scratch directory run the launcher by absolute path with `desktop /absolute/path/to/examples/portable_desktop.gran`. Type a note, check Complete and click Save. The [app](../examples/portable_desktop.gran) reads and replaces `note.txt` in the working directory. It persists the note text only.

`desktop::window` starts a frame. Add `label`, `input`, `editor`, `check` and `button` controls in order. `show` waits for the next event. `action` returns a button ID or an empty string on close. `value(event,index)` reads the zero-based control slot, including non-input controls. Rebuild the frame with updated state. The launcher compiles a temporary native program and connects it to the bundled [Tk host](../granlang/desktop.tcl). Standard input and output belong to the protocol. Use standard error for logs. This command requires a graphical session and leaves no packaged installer.

## 20. Coordinate work

Run `gran build --native examples/portable_workers.gran -o workers` and execute the resulting binary. Compare with `gran run examples/portable_workers.gran`. Expect 5, 17, 37 and 65 in order. The [producer](../examples/portable_workers.gran) closes the queue when finished.

| Operation | Behavior |
| --- | --- |
| `parallel::map(xs, transform, workers)` | Map an `IntFn` over `List<Int>`. Use 1–32 workers. Hosted native joins OS threads. Freestanding builds use Windows threads or Linux processes. Node computes sequentially. Neither version yields during the map. |
| `channel::open(capacity)` | Create a cooperative FIFO holding 1–65536 text messages. Treat the returned table as opaque. |
| `await channel::send(q,text)` | Wait for space and return `Ok(true)` or a closed-channel error. |
| `await channel::receive(q)` | Wait for a value, drain queued messages after close, then return an error. |
| `channel::size(q)`, `channel::close(q)` | Inspect pending count or close. Waiting tasks retry after short sleeps. Close a queue when no more messages are expected. |
| `tasks::cancel(job)`, `tasks::cancelled(job)` | Cancel a pending `Task<Unit>` and inspect cancellation. Repeated cancellation returns false. Awaiting the cancelled job completes without a value. |

These queues coordinate tasks on the [scheduler](portable-async.md). Do not share tables across OS threads. Cancellation does not interrupt a running statement, undo effects or cancel pending dependencies. Release network handles explicitly.

## 21. Serve HTTPS and use Redis

Start the [tasks API](portable-services.md) on a loopback port. In another terminal, using a certificate for the host you intend to connect to, run the following with your origin port and PEM paths.

```sh
gran gateway 8080 8443 cert.pem key.pem
curl --cacert cert.pem https://localhost:8443/tasks
```

The Node gateway listens on 127.0.0.1 by default and connects to the fixed IPv4 loopback origin. It requires TLS 1.2 or later, assigns a request ID and logs JSON on response completion. Limits include 128 connections, 8 KiB headers, 64 KiB request payloads and a 30-second idle timeout to the origin. It rejects chunked uploads and upgrades. Responses can stream. Only content type, content length and accept pass to the origin. Credentials, cookies and forwarding headers are omitted.

For custom policy, import `createGateway` from `selfhost/gateway.cjs` and pass `{upstream,cert,key,middleware:[check],log}`. Each synchronous `check(req,res)` may finish the response, return an HTTP error status or return nothing to continue. Authentication, certificate rotation and WSS require separate infrastructure. Keep the default binding until access controls and deployment have been reviewed. `GRAN_BIND` overrides the listen IP.

With a disposable local Redis instance on 6379 and an unused key, try the [round trip](../examples/portable_redis.gran).

```sh
gran build --js examples/portable_redis.gran -o redis-demo.cjs
node redis-demo.cjs 6379 gran-demo-unique
```

`redis::get(port,key)` returns `Result<Option<Str>,String>`. An absent key is `None` and empty text is `Some("")`. `set(port,key,value)` and `delete(port,key)` return boolean results. Delete returns false for an absent key. Each call blocks and opens one RESP2 connection to 127.0.0.1. Use UTF-8 keys up to 4096 bytes and values up to 1 MiB. There is no Redis authentication, TLS, pooling or transaction support. Use [SQLite](portable-services.md) for local SQL transactions.

## 22. Inspect a program

- `gran debug examples/portable_language.gran` stops before the first executable statement. Enter `b 24`, `continue`, `p issue`, then `continue`. The integer appears as `42n` in the Node inspector output. Other commands are `step`, `locals`, `clear` and `quit`. Breakpoints apply to entry-file statements. The debugger consumes stdin and writes prompts to stderr.
- `gran lsp` starts a stdio language server. It supports full-document synchronization, diagnostics, symbol completion, same-file definition lookup and formatting. Navigation uses lexical names and may choose the first shadowed binding. Diagnostics check the open entry with siblings on disk. The first compiler error uses UTF-16 positions in LSP.
- In VS Code set `gran.profile` to `portable`, `gran.compilerPath` to `node` and `gran.compilerArgs` to an array containing the absolute path to `selfhost/cli.cjs`. Choose `web` for browser apps. The extension uses `check --stdin --json` for diagnostics. Use the terminal debugger here. The extension's debug adapter targets the preview.

## 23. Cross-compile a Linux x64 binary

This section describes the minimal integer target. [The general x64 targets](independent.md) compile records, collections, generics, tasks, services and GRAN itself.

```sh
gran check --elf-x64-linux examples/portable_elf.gran
gran build --elf-x64-linux examples/portable_elf.gran -o factorial.elf
```

On Linux x86-64 run `./factorial.elf`. If transferred from Windows, set its executable bit first. The [factorial example](../examples/portable_elf.gran) prints 479001600. The [backend](../selfhost/elf.gran) generates ELF64 directly without invoking a C compiler, assembler or linker. It uses shorter instructions for zero and small constants and checks signed arithmetic overflow, which exits with status 1.

Use a single `fn main()`, unique local names, up to 512 locals, integer literals, `+`, `-`, `*`, comparisons, assignment, loops, braced branches and integer printing. Other functions, division, strings, collections and host APIs require a different backend. Prefer `--native` for general programs. The direct target is experimental, fixed-address and intended for small programs.

## 24. Migrate and verify

Run `gran migrate examples/core.gran examples/portable_language.gran` to check standalone entries without executing them. Inspect each JSON result. A failed entry sets a nonzero exit code. For trusted deterministic programs, `gran migrate --compare /path/to/preview/gran examples/core.gran examples/portable_elf.gran` runs both the preview reference interpreter and portable Node output. Both must succeed with identical stdout after newline normalization. Each program runs twice with host privileges. Avoid side effects. This comparison covers only the supplied inputs.

Keep Cargo interop, legacy syntax, preview full-stack packages and WASI on the preview path. Migrate one entry at a time, retain a known-good binary and compare behavior before switching. Neither command rewrites sources. Set `GRAN_DRIVER` to an absolute native compiler path to use a bootstrapped compiler through the launcher. Node still hosts the launcher, editor services and the HTTPS gateway.

From a checkout, choose a new output directory and run the following.

```sh
node scripts/bootstrap.mjs
node tests/evolution.cjs
node tests/projects.cjs
node tests/tools.cjs
node tests/gateway.cjs
node tests/redis.cjs
node scripts/bundle.mjs dist/GRAN-portable
node scripts/verify-kit.mjs dist/GRAN-portable
```

Gateway tests create a temporary identity with Node. Redis tests use an ephemeral protocol fixture unless `GRAN_TEST_REDIS_PORT` points to a disposable local server. The kit includes a SHA-256 file manifest, Relay, examples, compiler sources, the seed and offline checks. Verify an unpacked copy with `node scripts/verify-kit.mjs .` from its root. Checksums detect changes relative to the included manifest. They do not authenticate its publisher. Use a trusted source. The kit remains experimental pending independent runtime review, user trials, broader compatibility evidence and release approval.
