# Build a REST API with GRAN

This guide covers the Rust-backed preview. For the self-hosted compiler, follow [portable services](portable-services.md). Its example uses a polling loop and bound SQLite parameters.

The [tasks service](../examples/tasks/main.gran) uses the native application compiler, Tokio and SQLite. Route parameters also work with the WASI web adapter. Core 3 is a separate experimental compiler profile.

## Start locally

Run from the repository root with Rust, Cargo and a native C toolchain. The first build compiles the SQLite library. Use the checked-in [manifest](../examples/tasks/Cargo.toml) and lockfile for reproducible dependency versions.

~~~sh
cargo run --release --locked -- serve examples/tasks --native --locked --port 8080
~~~

The service listens on 127.0.0.1. Stop it with Ctrl+C. The database defaults to tasks.sqlite3 in the directory where you launch GRAN. Set GRAN_TASKS_DB to an absolute file path to choose another location. Create its parent directory first. Startup opens the database and creates the tasks table if needed. Restart with the same path to retain tasks. The default file and its sidecars are ignored by Git.

Use a second terminal. These examples use a POSIX shell and assume an empty database. If you already have data, substitute the ID returned by POST.

~~~sh
base=http://127.0.0.1:8080
curl -i "$base/health"
curl -i "$base/tasks" -H 'Content-Type: application/json' -d '{"title":"Test GRAN"}'
curl -i "$base/tasks"
curl -i "$base/tasks/1"
curl -i -X PUT "$base/tasks/1" -H 'Content-Type: application/json' -d '{"title":"Review tests"}'
curl -i -X DELETE "$base/tasks/1"
~~~

PowerShell can carry the returned ID through the requests automatically.

~~~powershell
$uri = 'http://127.0.0.1:8080/tasks'
$task = Invoke-RestMethod $uri -Method Post -ContentType application/json -Body '{"title":"Test GRAN"}'
Invoke-RestMethod "$uri/$($task.id)" -Method Put -ContentType application/json -Body '{"title":"Review tests"}'
Invoke-RestMethod $uri
Invoke-RestMethod "$uri/$($task.id)" -Method Delete
~~~

| Request | Success |
|---|---|
| GET /health | 200 with process status |
| POST /tasks | 201 with the generated id and trimmed title |
| GET /tasks | 200 with the latest 100 tasks, newest ID first |
| GET /tasks/:id | 200 with one task |
| PUT /tasks/:id | 200 with the replacement task |
| DELETE /tasks/:id | 204 with an empty body |

Writes require application/json and exactly one title string containing 1–120 Unicode scalar values after trimming. NUL is invalid. A malformed JSON body returns 400 with line and column, invalid fields return 422, unsupported media types return 415 and oversized bodies return 413. IDs must be positive decimal Int values without leading zeros. Invalid IDs return 400, missing tasks return 404 and unsupported methods return 405 with Allow. Database failures return a generic 500 and log details to stderr. This loopback example allows every caller to read and modify all tasks. It has no user accounts or authentication.

## Add these features to a project

Copy the relevant entries from the tasks manifest. Under package.metadata.gran, web enables Router, async enables tasks and sqlite enables both sqlite and tasks. Add tiny_http for web, Tokio with rt-multi-thread, time and sync for async, and rusqlite with bundled for SQLite. Existing synchronous projects require only their current dependencies. Select --native for async and SQLite projects. Use gran api route_async and gran api Database to inspect signatures.

### HTTP routing

Register method and path with Router.route or Router.route_async. A segment starting with a colon captures one nonempty component. Names use ASCII letters, digits and underscores and must be unique within a route. A pattern such as /teams/:team/tasks/:id exposes req.params["team"] and req.params["id"]. Query keys live in req.query. Path decoding preserves literal plus signs, decodes percent escapes once and rejects invalid UTF-8, controls and escaped separators.

An exact route wins. Other patterns are tried in registration order, so register more specific paths first. Method selection follows path selection. Duplicate registrations and equivalent patterns with different parameter names fail at setup. A literal segment beginning with a colon now denotes a parameter. Request struct literals need the new params field. Use Router.handle for tests that provide a body without opening a socket.

### Async work

Use tasks::run(future) at a synchronous entry point. Inside async functions use .await. tasks reexports spawn, spawn_blocking, yield_now, sleep and timeout. Spawned tasks return join handles. A timeout limits waiting and a blocking job already in progress can still finish. The shared Tokio runtime enables timers. Avoid nested tasks::run calls inside the runtime.

Router.route_async accepts an async function or owning async closure that borrows a Request and returns a Response. The native HTTP host uses one worker per active request, including time spent waiting on async work. GRAN_WORKERS defaults to 4 and accepts 1–64. The worker pool bounds simultaneous requests. Async handlers can overlap independent tasks within that limit.

### SQLite

Database::open(path) opens one connection synchronously with foreign keys enabled and a five-second busy timeout. Clone the handle to share it. Database.call runs a closure on a blocking worker. Database.transaction commits on success and rolls back a failed closure. Both return an awaitable Result with sqlite::Error. Capture owned values with move and return owned rows. Use bound parameters for values. The example uses params! and OptionalExtension for missing rows.

A semaphore serializes operations per shared connection before they enter the blocking pool. The blocking job holds the permit until completion, even if its caller stops waiting. A panic can poison the connection and subsequent requests then report Unavailable. Avoid automatic retries for writes with unknown outcomes.

## Verify

~~~sh
cargo run --release --locked -- test examples/tasks --native --locked
cargo test --release --locked --test native tasks_api
~~~

The first command exercises rollback, scheduling and timeout behavior. The second launches a server on a temporary port and database, sends concurrent writes, restarts the server and verifies CRUD and validation responses. With GRAN_TARGET=wasm it checks the explicit native requirement. The [shared router tests](../examples/api/main.gran) run under both hosts.
