# GRAN

## GRAN 0.1 beta

Install the self-hosted compiler with Node.js 24+ and npm. This command uses the GitHub prerelease directly.

~~~sh
npm install --global --ignore-scripts https://github.com/anubhav-n-mishra/GRAN/releases/download/v0.1.0-beta.1/gran-0.1.0-beta.1.tgz
gran init my-app
gran test my-app
gran run my-app
~~~

The starter prints `42`. See the [installation guide](docs/install.md) for the [Windows and Linux x64 downloads](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v0.1.0-beta.1), removal instructions and platform requirements. This beta is separate from the Rust-based 0.4.1 preview.

## Self-hosted compiler

[The GRAN compiler](selfhost/compiler.gran) builds itself, native programs, browser apps and [Pressroom](examples/pressroom/portable.gran). The [independent Windows and Linux x64 kits](docs/independent.md) compile and run GRAN programs with no external compiler or Node installation. Each includes a prepared runtime. Start a source bootstrap with Node 22+ or Node 24+ for all examples. The original native C path requires GCC.

~~~sh
node scripts/bootstrap.mjs --js-only
node tests/portable.cjs --js-only
node selfhost/seed.cjs run examples/core.gran
node selfhost/seed.cjs build --web examples/relay/main.gran --css examples/relay/style.css -o Relay.html
~~~

Open Relay.html to try a local project board. To verify native self-compilation, run both scripts again without `--js-only`. Run `node scripts/bundle.mjs` to assemble a portable kit in a new `dist/GRAN-portable` directory. The [self-hosting guide](docs/selfhost.md) explains the bootstrap, language subset, runtime requirements and migration limits.

[Phases 17–24](docs/portable-development.md) add typed lists and options, local packages, desktop controls, workers, HTTPS, Redis, editor services, a direct Linux x64 target and migration checks. Try the [article example](examples/portable_language.gran) and a new project with the local launcher. On Windows use `.\gran.cmd` in place of `sh gran.sh`.

~~~sh
sh gran.sh run examples/portable_language.gran
sh gran.sh init demo
sh gran.sh test demo
sh gran.sh run demo
~~~

Use `node scripts/verify-kit.mjs dist/GRAN-portable` to check the assembled kit. The portable profile is experimental. Keep the preview for Cargo interop and WASI.

The checkout's `gran.cmd` and `gran.sh` select this compiler. For existing Cargo projects, WASI, Tokio services, Tk and editor diagnostics use the installed 0.4.1 preview below. There is no automatic fallback.

[Phase 12](docs/selfhost.md#phase-12-correctness-checks) covers eight audit regressions, including native records with result fields, interface checking, generics, float literals and Relay saves across tabs. Rebuild existing HTML apps to use the updated runtime.

[Phase 13](docs/selfhost.md#phase-13-native-memory-management) adds automatic memory reclamation to self-hosted native builds. Lists can now grow without copying every previous element on every append. Rebuild existing native programs to pick up these changes.

[Phase 14](docs/portable-library.md) brings text, numbers, collections, algorithms, graphs, files, console I/O, JSON, CSV and an HTTP client to the self-hosted compiler. Try `node selfhost/seed.cjs run examples/portable_data.gran` offline. Only HTTP requests require the curl executable.

[Phase 15](docs/portable-services.md) adds a loopback HTTP server, concurrent HTTP requests, SQLite transactions and streaming file I/O. Try the [persistent tasks API](examples/portable_tasks.gran) with Node 24 or later.

~~~sh
node selfhost/seed.cjs run examples/portable_tasks.gran
~~~

Open [the task list](http://127.0.0.1:8080/tasks) or run `node selfhost/seed.cjs run examples/portable_parallel.gran` in another terminal. Stop the server with Ctrl+C. The [native build instructions](docs/portable-services.md) produce standalone executables with GCC and system SQLite.

[Phase 16](docs/portable-async.md) adds native `async fn`, typed tasks, `await`, HTTP streaming and WebSocket servers. Start the [live example](examples/portable_live.gran) with Node 24+ or build it with the native compiler.

~~~sh
node selfhost/seed.cjs run examples/portable_live.gran
~~~

Open [the live dashboard](http://127.0.0.1:8080/) and send a WebSocket message while the server streams five events. Stop any other server using port 8080 first.

## GRAN 0.4.1 preview · Rust backend

[Compatibility and release checks](docs/stability.md) · [Portfolio case study](docs/portfolio.md) · [Developer trial](docs/trial.md)

<img src="assets/gran-wordmark.png" alt="GRAN" width="420">

[![Compiler and editor checks](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml)

[Language reference](LANGUAGE_SYNTAX.md) · [Algorithms and data structures](docs/algorithms.md) · [VS Code](editors/vscode/README.md) · [Examples](examples) · [Contributing](CONTRIBUTING.md)

Write console tools, web applications, desktop windows and reusable libraries in **`.gran`**. GRAN produces native binaries by default. Its compiler, command line, tests, GUI and packaging have no Python dependency.

```gran
let parts = split("tea,coffee,tea", ",");
let unique = lists::unique(&parts);
print(join(&unique, " / "));
```

## Install the Rust-based preview

Clone the repository and enter its root directory.

```sh
git clone https://github.com/anubhav-n-mishra/GRAN.git
cd GRAN
```

Install stable [Rust and Cargo](https://rustup.rs/) with a working native linker. From the GRAN checkout run the following command.

```sh
cargo install --path . --locked
```

Cargo installs one `gran` executable in its bin directory. Make sure that directory is on `PATH`. The compiler embeds its templates, library and host assets. You can run it outside the checkout. Rust 1.89 or later is required to build the compiler. The tested compiler was Rust 1.100.1.

```sh
gran --version
gran new hello
gran run hello -- Ada
gran test hello
gran build hello --locked
```

The build command prints the artifact path. For an update from a newer checkout, repeat the installation command. Remove a Cargo installation with `cargo uninstall gran-lang`. This repository supports local installation. No public registry publication is required.

## Read and write structured data

Run `gran run examples/json_data.gran` to update a JSON object or `gran run examples/csv_data.gran` to append a row to a CSV table. Both examples parse their output again and check that the data survived. See [JSON and CSV](LANGUAGE_SYNTAX.md#json-and-csv) for error handling and format details.

## Try a shortest path

```sh
gran run examples/routes.gran
gran test tests/algorithms.gran --release
gran api shortest_path
```

The first command prints `A -> C -> B -> D (6)`. The cheapest route takes three edges. The two-edge route through B costs 10. Change an edge weight in [routes.gran](examples/routes.gran) and run it again. The [algorithm guide](docs/algorithms.md) explains how to model directed edges, handle disconnected vertices and choose a collection.

Install the [GRAN VS Code extension](editors/vscode/README.md) for highlighting, live diagnostics, autocomplete, formatting, linting and Core debugging. Open `examples/core.gran` and run **GRAN: Debug Core File** to inspect a recursive function. For Preview type and ownership errors, run **GRAN: Check Saved Program**.

## Start an application

| Create | Try it | Requirements |
| --- | --- | --- |
| `gran new terms --console` | `gran run terms -- --text "tea coffee tea" --unique` | Native toolchain |
| `gran new site --web` | `gran serve site --port 8080` | Cargo fetches the HTTP dependency on first build |
| `gran new studio --fullstack` | `gran serve studio --port 8080` | [Browser, shared records and HTTP server](docs/fullstack.md) |
| `gran new cleaner --desktop` | `gran run cleaner` | Tcl/Tk 8.6+ with `wish` on PATH and a graphical session |
| `gran new math-kit --lib` | `gran test math-kit` | A library can be linked from another GRAN project |

Open [the word counter](http://127.0.0.1:8080/) or [its health endpoint](http://127.0.0.1:8080/health) while the server is running. Stop it with Ctrl+C. For desktop builds set `GRAN_WISH` to the path of the Tk executable if it is not named `wish`.

An application entry point is `main.gran`. Library projects use `lib.gran`. The compiler also runs standalone programs with `gran file.gran`. A project directory, entry file or standalone file can be supplied wherever a path is accepted. The current directory is the default.

## Language and tools

```gran
class Counter(value: Int) {
    fn add(mut self, amount: Int) -> Int
        requires(amount > 0)
        ensures(result == old(self.value) + amount)
    {
        self.value += amount;
        self.value
    }
}

var counter = Counter::new(40);
let answer = counter.add(2);
print(f"Answer: {answer}");
```

| Command | Purpose |
| --- | --- |
| `gran api split --json` | Search embedded library declarations |
| `gran outline examples/api --json` | Locate declarations, methods and tests |
| `gran check examples/site --json --locked` | Check types and ownership, return source diagnostics |
| `gran test examples/features.gran --release` | Run named tests with optimization and contracts |
| `gran bench examples/console.gran --iterations 20 -- --text "one two"` | Measure repeated release launches |
| `gran emit factorial.gran` | Inspect generated Rust |
| `gran bootstrap` | Rebuild the compiler twice from this checkout and compare generated modules |

Commit the sources, Cargo.toml and Cargo.lock. Generated `.gran/` and `target/` directories are disposable. `--locked` requires a current lockfile. Standalone programs get a private manifest in `.gran/<filename>/`. Build scripts, procedural macros and applications run with local privileges. Use trusted projects only.

For portable builds install Node 24+ and the Rust WASI target with `rustup target add wasm32-wasip1`. Use `gran run examples/features.gran --wasm`. Set `GRAN_TARGET=wasm` to change the default, or pass `--native` explicitly. Native console and web binaries run without the GRAN compiler, Node or a language interpreter. Desktop programs require Tk.

## Run a SQLite REST API

From this checkout, start the [tasks service](examples/tasks/main.gran) with `cargo run --release --locked -- serve examples/tasks --native --locked --port 8080`. Visit [the tasks endpoint](http://127.0.0.1:8080/tasks) to see saved tasks. The [service guide](docs/services.md) includes curl and PowerShell requests, named routes, async handlers and transaction behavior.

## Package a desktop app

```sh
gran run examples/notebook --locked
gran package examples/notebook --native --locked -o Notebook-native
gran package examples/notebook --wasm --locked -o Notebook-wasi
```

[Notebook](examples/notebook/main.gran) edits UTF-8 files with Open, Save As and discard confirmation. Both packages require Tk. The WASI folder includes a Node launcher and Launch.cmd for Windows. See the [desktop guide](docs/desktop.md) for setup and tests.

## Build a full-stack app

```sh
gran build examples/pressroom --locked
gran serve examples/pressroom --locked --port 8080
```

Open [Pressroom](http://127.0.0.1:8080/) and request a poster quote. The client and server share validation, while the server calculates prices. The [full-stack guide](docs/fullstack.md) covers typed JSON requests, error handling and WASI builds.

## Build a browser app

```sh
gran check --web examples/core_daymark.gran
gran build --web examples/core_daymark.gran -o daymark.html
```

Open `daymark.html` in a browser. [Daymark](examples/core_daymark.gran) uses GRAN functions for components, events, saved tasks and hash routes. See the [browser guide](docs/browser.md) for JavaScript output, styling and tests.

## Try Core 3

[Core 3](docs/specification/core3.md) adds F32 and F64, generic functions, interfaces with static dispatch, sibling file modules, exhaustive match statements and recoverable Result errors. Both the reference machine and x86-64 compiler use the same checked program.

```sh
gran run --reference examples/core_shapes.gran
gran run --reference examples/core_results.gran
gran inspect hir examples/core_shapes.gran
gran run --core examples/core_results.gran
```

The [shapes example](examples/core_shapes.gran) measures a rectangle through an interface. The [percentage example](examples/core_results.gran) calls a [sibling module](examples/core_rates.gran) and handles a zero denominator. For native requirements, see below.

## Build a standalone Core program

[Core 2](docs/specification/core2.md) adds UInt, Byte, immutable integer lists and sets, records and inline modules to the reference compiler. On Linux and Windows x86-64 with GCC on PATH, build directly from GRAN instructions to assembly and link an executable.

```sh
gran run --core examples/core_native.gran
gran inspect asm examples/core_native.gran
gran build --core examples/core_native.gran -o report
```

Use a fresh output path and add .exe on Windows. The [native backend](docs/architecture/native.md) is experimental. The wider preview language keeps the default Rust-backed build.

## Try the reference compiler

After installing from this checkout, run the [recursive example](examples/core.gran) through GRAN's experimental Core compiler. No application build or external dependencies are needed for reference execution.

```sh
gran check --reference examples/core.gran --json
gran run --reference examples/core.gran
gran inspect tokens examples/core.gran
gran inspect ast examples/core.gran
gran inspect hir examples/core.gran
gran inspect mir examples/core.gran
```

The original Core 1 subset supports Int, Bool, String, Unit, functions, local variables, if, while and print. Normal run and build commands keep the wider preview language. Read the [grammar](docs/specification/core.md), [compiler walkthrough](docs/internals/core.md), [design decisions](docs/architecture/foundation.md), [roadmap](ROADMAP.md) and [status](docs/status.md).

## How GRAN builds itself

The [Rust bootstrap](compiler/bootstrap.rs) compiles the shared compiler modules in the common subset of Rust and GRAN. The [GRAN entry point](compiler/main.gran) uses GRAN's prelude and named tests. The resulting compiler builds another generation from the same fifteen `.gran` sources. `gran bootstrap` checks their generated Rust for byte equality and runs the resulting compiler's tests. Preview builds delegate type and borrow checking, optimization and linking to Rust and Cargo. Core checks and executes its own instructions.

Run `cargo test --locked --release` for the regression suite. Read the [architecture decision](docs/architecture.md), [verification record](docs/verification.md), [benchmarks](benchmarks/README.md) and [CI matrix](.github/workflows/ci.yml) before evaluating a deployment. GRAN 0.4 is experimental. Compatibility can change before 1.0.

## Examples and documentation

- [Language and standard library](LANGUAGE_SYNTAX.md) · [Coding agent guide](docs/agents.md)
- [Desktop list cleaner](examples/desktop/main.gran) · [HTML word counter](examples/site/main.gran) · [JSON API](examples/api/main.gran)
- [Console word counter](examples/console.gran) · [Inventory CLI](examples/inventory.gran) · [Wallet](examples/features.gran)
- [Original LLVM project](legacy/README.md) · [Apache License 2.0](LICENSE)

## Project maintenance

- [Changelog](CHANGELOG.md) and [contributing guide](CONTRIBUTING.md)
- [Security policy](SECURITY.md) and [legacy MIT license](legacy/LICENSE)
