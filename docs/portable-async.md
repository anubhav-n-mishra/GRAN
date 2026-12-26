# Async GRAN, WebSockets and HTTP streaming

**Runtime scope.** Freestanding builds now support WebSocket text messages, streaming HTTP, timers, channels and concurrent IPv4, hostname and HTTPS requests. Check the [native service requirements](native-services.md) for OS libraries, examples and limits. The commands below describe the hosted toolchain.

The [self-hosted compiler](selfhost.md) supports `async fn`, typed tasks and `await` on native and Node targets. You can overlap requests, serve WebSocket messages and send HTTP chunks from one process. The browser can connect to a service using standard WebSocket and EventSource APIs. The compiler rejects async functions and host modules in `--web` programs.

## Run the live example

From the checkout or unpacked portable kit, use Node 24 or newer.

~~~sh
node selfhost/seed.cjs run examples/portable_live.gran
~~~

Open [the dashboard](http://127.0.0.1:8080/). Five server-sent events arrive at roughly 400 ms intervals. Send a message while the counter advances. The server echoes it over a separate WebSocket. Refresh to start another stream. The [source](../examples/portable_live.gran) includes the GRAN server and a small browser client embedded as HTML and JavaScript.

For a native build, install GCC or MinGW-w64, then run `node scripts/bootstrap.mjs`. Use fresh output filenames. Run the following commands in PowerShell.

~~~powershell
.\target\portable\gran.exe build --native examples/portable_live.gran -o live.exe
.\live.exe 8080
~~~

On Linux run the equivalent commands.

~~~sh
target/portable/gran build --native examples/portable_live.gran -o live
./live 8080
~~~

Pass port 0 to request a free port and use the printed URL. Stop with Ctrl+C. The executable needs neither Node nor Rust. The server binds to 127.0.0.1. It provides no authentication, origin checks or TLS termination. Use test data only.

| Endpoint | Try it |
|---|---|
| GET / | Open the dashboard in the browser. |
| GET /events | Run `curl -N http://127.0.0.1:8080/events` to watch each event arrive. In PowerShell use curl.exe. |
| GET /health | Expect `{"ok":true}` even while the stream is active. |
| ws://127.0.0.1:8080/echo | Send UTF-8 text and receive the same message. |

## Tasks and suspension

Save this example as pairs.gran and run `node selfhost/seed.cjs run pairs.gran`.

~~~gran
async fn label(text: Str, ms: Int) -> Str {
    await tasks::sleep(ms);
    return text;
}
async fn main() {
    let slow: Task<Str> = label("second",100);
    let fast = label("first",1);
    print(await fast);
    print(slow.await);
}
~~~

An async call evaluates its arguments and queues a task immediately. The declared return type describes the value obtained by awaiting it. An async function with no return type produces `Task<Unit>`. Await a unit task as a statement. Either `await job` or `job.await` suspends the current async function. Prefix await binds more tightly than arithmetic. Use `(await job).field` to access a field of the result.

- Start multiple calls before awaiting them to overlap work. Awaiting each call before starting the next gives sequential execution.
- `tasks::ready(job)` checks completion without consuming the result. Multiple callers can await the same task. A completed task retains its result as long as a reference is live.
- `await tasks::yield_now()` gives other tasks a turn. `await tasks::sleep(ms)` uses a monotonic timer from 0 through 86400000 milliseconds. Out-of-range delays fail the program.
- Use `Task<Result<T,String>>` for fallible operations. In a function that returns a Result, `let response = await async_io::get(url)?;` propagates an error. The caller can also match the awaited Result directly.
- Both `fn main()` and `async fn main()` are valid. A synchronous entry point can enqueue work. The dispatcher runs until all scheduled tasks finish, including calls whose handles were discarded. Handle errors explicitly inside background tasks. Discarding a handle discards its result and does not cancel the task.

### Execution model

Each scheduler turn visits the tasks present at its start in insertion order. A ready task runs until it awaits another task or returns. Newly queued tasks start on a later turn. An idle dispatcher sleeps until a timer is due. The queue holds up to 1024 tasks including timers and entries completing in the current turn. Exhaustion or an unresolvable wait fails the program.

Native code uses a compiler-generated state machine and a traced frame per task. Locals, expression temporaries, parameters and pending results survive garbage collection. A frame can retain the most recent value of each slot until reuse or completion. The [native scheduler](../selfhost/scheduler.c) runs on one thread. The [Node scheduler](../selfhost/scheduler.js) uses generators with the same cooperative turn order. Neither scheduler interrupts CPU-bound code. Synchronous SQLite, file access, `network::wait`, `network::sleep` and long `server::poll` calls block other GRAN tasks. [Phase 20](portable-development.md#20-coordinate-work) adds cancellation for pending unit tasks, bounded FIFO queues and joined native integer maps.

## Await HTTP work

The [async_io module](../selfhost/std/async_io.gran) polls existing nonblocking operations and yields for two milliseconds between empty polls. It supports these calls.

| Call | Awaited result |
|---|---|
| `async_io::get(url)` | A Result containing an HTTP response table. The default timeout is 15 seconds. |
| `async_io::response(id)` | A Result containing the response to an existing `network::start` job. Use one consumer per handle. |
| `async_io::next_request()` | A Result containing the next HTTP request or WebSocket event. Call `server::listen(port)` first. |

Use `http::status` and `http::body` for buffered responses. Non-success status codes still yield a response. See [portable services](portable-services.md) for timeouts, buffer limits and `network::cancel`. Native clients use curl. Node clients use worker threads.

## Stream a download

The [http_stream module](../selfhost/std/http_stream.gran) delivers binary GET responses incrementally. This function counts bytes without retaining the entire body.

~~~gran
async fn count(url: Str) -> Result<Int,String> {
    let id = http_stream::open(url,30)?;
    var size = 0;
    while true {
        let chunk = await http_stream::read(id)?;
        if len(chunk) == 0 { return Ok(size); }
        size += len(chunk);
    }
    return Ok(size);
}
~~~

- `open(url,seconds)` starts an HTTP or HTTPS GET. Use a timeout of 1–120 seconds. Up to 16 streaming downloads can be active. Redirects are not followed.
- Await one read at a time per handle. A read returns 1–16384 bytes as `List<Int>` or an empty list at EOF. A read may split a UTF-8 scalar or combine multiple server writes. Use `streams::write` to copy each chunk to a binary file.
- EOF and transport errors release the handle. HTTP 400 and higher return errors. A failed transfer may already have yielded bytes. Call `http_stream::cancel(id)` on early exit, including when a downstream file operation fails.
- The native adapter uses curl with an operating-system pipe. The Node worker waits for acknowledgement before forwarding another block. Both limit unread data instead of accumulating a response in memory.

## Send a streaming response

Call `server::begin_stream(req,200,"text/event-stream")` once, `server::chunk(req,text)` for each nonempty UTF-8 chunk and `server::end_stream(req)` once. Each call returns `Result<Bool,String>`. For server-sent events send a payload such as `"data: hello\n\n"`. End the stream even after an application error if the connection remains writable.

Use HTTP/1.1 with a body-bearing status and method. Each write accepts 1–65536 bytes. Queued output is limited to about 1 MiB per connection. A slow peer can exhaust that limit and cause a disconnect. Success means bytes were accepted for writing. Keep the listener polling while other tasks write. Incoming HTTP request bodies still require Content-Length and are buffered up to 64 KiB. Chunked uploads are unsupported.

## WebSocket server

The [ws module](../selfhost/std/ws.gran) uses the same listener and event table as HTTP. Dispatch WebSocket events before ordinary routes. The request ID and path identify a connection across messages.

1. If `ws::requested(req)` is true, check `server::path(req)` and call `ws::accept(req)` to upgrade or send a normal HTTP rejection.
2. If `ws::message(req)` is true, read `server::body(req)`. Send a text frame with `ws::send(req,text)`. A retained accepted request also identifies the connection.
3. Use `ws::close(req)` for a local normal close. Treat `ws::closed(req)` as a notification of peer closure. Handle send failures too, since the peer may already have disconnected.

The server accepts masked client text frames and fragmented UTF-8 messages up to 65536 bytes, handles ping/pong, and rejects binary messages, invalid encoding and NUL. Connections have an idle timeout of about 60 seconds. The hosted native handshake uses Windows CryptoAPI, Linux AF_ALG or macOS CommonCrypto. The [freestanding runtime](freestanding.md) computes the WebSocket opening digest in GRAN. Node uses built-in crypto. The API covers the server side. There is no outgoing WebSocket client, extension negotiation or TLS listener.

## Reproduce the checks

~~~sh
node scripts/bootstrap.mjs
node tests/async.cjs
~~~

For Node-only execution append `--js-only` to both commands. For browser checks, install playwright-core as in CI, make it available on NODE_PATH, set CHROME to a Chromium executable and run `node tests/async.cjs --browser`. The [test harness](../tests/async.cjs) starts local peers on unused ports, compiles the [scheduler and transfer fixture](../tests/async.gran) and exercises the live application. It requires no external web service.
