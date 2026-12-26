# Portable services in GRAN

**Runtime scope.** The freestanding profile also supports SQLite, Redis, multiplexed HTTP and file streams. Check the [native service requirements](native-services.md) for OS libraries, examples and limits. The commands below describe the hosted toolchain.

Build a small persistent task service with the [self-hosted compiler](selfhost.md). The [server](../examples/portable_tasks.gran) routes requests, validates JSON, binds values to SQLite statements and optionally appends to a log. The [client](../examples/portable_parallel.gran) starts two HTTP requests before it waits for either result. Neither program needs Rust, Cargo or npm packages.

## Run locally

From the checkout or unpacked compiler kit, use Node 24 or newer. Run the first command in one terminal and the second in another.

~~~sh
node selfhost/seed.cjs run examples/portable_tasks.gran
node selfhost/seed.cjs run examples/portable_parallel.gran
~~~

On a fresh database the client prints `200` and `[]`. Open [the task list](http://127.0.0.1:8080/tasks) to see the JSON. Stop the server with Ctrl+C. Restart from the same directory to keep using the same database. To pass application arguments, build an executable or use `build --js` and run the resulting .cjs file with Node.

### Native build

Run `node scripts/bootstrap.mjs` once with Node and GCC. Use fresh output names because the compiler refuses to overwrite files. The native compiler reads resources from the working directory or GRAN_HOME. The resulting programs run without the compiler or Node.

Windows PowerShell with MinGW-w64

~~~powershell
.\target\portable\gran.exe build --native examples/portable_tasks.gran -o tasks.exe
.\target\portable\gran.exe build --native examples/portable_parallel.gran -o parallel.exe
.\tasks.exe 8080 portable-tasks.sqlite3 access.log
~~~

Linux

~~~sh
target/portable/gran build --native examples/portable_tasks.gran -o tasks
target/portable/gran build --native examples/portable_parallel.gran -o parallel
./tasks 8080 portable-tasks.sqlite3 access.log
~~~

In another terminal run `./parallel http://127.0.0.1:8080` or `.\parallel.exe http://127.0.0.1:8080`. The server accepts a port (default 8080, 0 selects a free port), a database path (default portable-tasks.sqlite3) and an optional append-only log path. The log records one method per routed request. Use separate files for data and logging.

| Operation | Native dependency | Node implementation |
|---|---|---|
| Incoming HTTP | System sockets. The compiler links Winsock on Windows. | HTTP worker thread |
| Outgoing `network` jobs | Recent curl on PATH on Unix, system curl.exe on Windows | HTTP and HTTPS workers |
| SQLite | System winsqlite3.dll, libsqlite3.so.0 on Linux or /usr/lib/libsqlite3.dylib on macOS | Built-in node:sqlite, which may emit an experimental warning |
| File streams | C standard library | Built-in fs module |

The native compiler loads SQLite at runtime. Missing SQLite returns an error at open. For manual C builds link with `-lws2_32` for Windows servers and `-ldl` where the system requires it for dynamic loading. The original synchronous [http client](portable-library.md#http-client) uses curl on both targets. The four new modules are rejected by browser builds.

## Try the API

With the server running, use PowerShell to create and update a task, read the collection and remove that task.

~~~powershell
$base = 'http://127.0.0.1:8080/tasks'
$task = Invoke-RestMethod $base -Method Post -ContentType 'application/json' -Body '{"title":"Review GRAN"}'
Invoke-RestMethod "$base/$($task.id)" -Method Put -ContentType 'application/json' -Body '{"title":"Reviewed"}'
Invoke-RestMethod $base
Invoke-RestMethod "$base/$($task.id)" -Method Delete
~~~

Or use curl from a Unix shell.

~~~sh
curl -i -H 'Content-Type: application/json' -d '{"title":"Review GRAN"}' http://127.0.0.1:8080/tasks
curl -i http://127.0.0.1:8080/tasks
~~~

| Route | Success |
|---|---|
| GET /health | 200 with `{"ok":true}` |
| GET /tasks | 200 with up to 100 tasks ordered by descending ID |
| POST /tasks | 201 with the created task |
| GET /tasks/ID | 200 with one task |
| PUT /tasks/ID | 200 with the updated task |
| DELETE /tasks/ID | 204 with an empty body |

Send exactly one string field named `title`. After trimming, its length must be 1–120 Unicode scalars. The example uses 400 for malformed JSON or ID, 404 for a missing route or task, 405 for unsupported operations on task routes, 415 for a wrong media type and 422 for validation failures. Unexpected database errors go to stderr with a generic 500 response. This is an unauthenticated local demo. Keep it on loopback and use disposable data.

## Programming model

Host operations return `Result` values with string errors. Use `?` to propagate failures or `match` to recover. Integer handles belong to a process and a specific module. Close or consume them even on early returns. Use a helper function for work that can fail and clean up in its caller. See the [integration program](../tests/services.gran) for complete examples.

### HTTP server

- [server::listen](../selfhost/std/server.gran) takes a port from 0 to 65535 and returns the bound port. One listener per process binds IPv4 127.0.0.1. `server::stop()` closes it and outstanding connections.
- `server::poll(ms)` waits up to 0–60000 milliseconds for one complete request. Check `server::ready(req)` before dispatch. A timeout returns an empty table. Poll again to advance pending reads and writes. Native builds use nonblocking sockets. Node runs the listener in a worker.
- Read `server::method(req)`, `path(req)`, `content_type(req)` and `body(req)`. The request target includes any query string. Routing and decoding belong to the application.
- Answer once using `server::json(req,status,text)`, `text(req,status,text)` or `reply(req,status,mime,text)`. Serialize JSON yourself. Status must be 200–599. Supply an empty body for 204 or 304. A successful reply means the response was accepted for writing. Keep polling to drain queued output.
- Plan for up to 32 connections, 8 KiB of headers, 64 KiB of request body and 1 MiB per buffered reply. Use HTTP/1.x with Host and Content-Length for bodies. Text must be UTF-8 without NUL. Use one request per connection. For WebSocket upgrades and chunked replies, see [async programs](portable-async.md). These hosted listeners do not support chunked uploads, TLS termination or arbitrary headers. For native Linux TLS use [the freestanding listener](native-services.md#serve-https-on-loopback). A slow database call or a blocking wait delays other handlers.

### Concurrent HTTP client

Start work with [network::get(url)](../selfhost/std/network.gran) or `network::post(url,body)` for a 15-second deadline. Use `network::start(method,url,body,seconds)` for GET, DELETE, POST, PUT or PATCH with 1–120 seconds. GET and DELETE require empty bodies. Other methods send application/json. Use an HTTP or HTTPS URL from a trusted source.

- Start up to 16 jobs. Each uses a curl child and temporary streams on native targets or a Node worker. Inside an async function use `await async_io::response(id)` to yield until a job completes.
- `network::poll(id)` returns immediately. If `network::ready(response)` is false, retain the ID and poll later. Use `network::sleep(ms)` for a short pause of 1–60000 ms outside a server loop.
- `network::wait(id)` blocks for completion. Check `http::status(response)` and `http::body(response)`. HTTP error statuses are completed responses. Transport failures, timeouts and invalid text return errors. Responses are buffered up to 8 MiB. Redirects are not followed.
- A completed poll, wait or `network::cancel(id)` consumes the job. Reusing its ID returns an error. Cancellation cannot undo a request already processed by the peer.

### SQLite

[sqlite::open(path)](../selfhost/std/sqlite.gran) opens or creates a file. Use `:memory:` for temporary data. There are 16 connection slots and a one-second busy timeout. SQL execution is synchronous.

~~~gran
fn find(db: Int, id: Int) -> Result<Table,String> {
    let params = dictionary();
    sqlite::integer(params,id);
    return sqlite::query(db,"SELECT id,title FROM tasks WHERE id=?",params);
}
~~~

- Use one statement per call. Append values to a fresh dictionary in placeholder order with `sqlite::text(params,s)`, `integer(params,n)` or `null(params)`. Use up to 256 anonymous `?` placeholders. Pass `dictionary()` for no parameters. Keep SQL structure fixed and bind user data separately.
- `sqlite::exec(db,sql,params)` returns the change in SQLite's total change count. `sqlite::query(db,sql,params)` returns rows. Give each column a unique name. Read `sqlite::rows(result)`, then `sqlite::get(result,zeroBasedRow,column)`. Values come back as text. Test `sqlite::is_null(result,row,column)` to distinguish NULL from an empty string. Convert blobs explicitly, for example with SQL hex().
- Results are limited to 10000 rows, 256 columns, 65536 cells and 4 MiB of combined keys and values. Use LIMIT and pagination. Use `sqlite::begin(db)` for BEGIN IMMEDIATE, then `commit(db)` or `rollback(db)`. Roll back on failure before reusing the connection. Finish with `sqlite::close(db)`.

### Streaming files

[streams::open(path,mode)](../selfhost/std/streams.gran) supports read (`r`), truncate or create (`w`) and append or create (`a`). Up to 64 files may be open. These calls are synchronous.

- `streams::read(handle,limit)` returns up to 1–65536 bytes as a list of integers. An empty list means EOF. Pass the list to `streams::write(handle,bytes)` to copy one chunk. All values must be 0–255.
- `streams::line(handle)` returns one UTF-8 line including its LF or CRLF. An empty string means EOF. The final line may lack a terminator. NUL, invalid encoding and lines longer than 65536 bytes including terminators return errors. An error can advance the stream.
- `streams::write_text(handle,text)` adds no newline. Use `streams::flush(handle)` to make buffered output visible and `streams::close(handle)` to release the handle. Flushing does not guarantee crash durability. Use [http_stream](portable-async.md#stream-a-download) for incremental downloads. SQL results remain buffered.

## Verify locally

~~~sh
node scripts/bootstrap.mjs
node tests/services.cjs
~~~

For Node only, append `--js-only` to both commands. The [test harness](../tests/services.cjs) launches loopback peers on ephemeral ports in a temporary directory. It exercises both examples, overlapping requests, cancellation, malformed input, partial connections, transactions, persistence, binary copies and browser diagnostics. No external service or database server is needed.
