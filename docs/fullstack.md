# A full-stack app in GRAN

Build the compiler from this checkout with `cargo install --path . --locked`. A full-stack project combines a [Core browser client](browser.md), shared declarations and a [preview HTTP server](services.md) in one artifact.

## Start a project

```sh
gran new studio --fullstack
gran serve studio --port 8080
```

Open [localhost](http://127.0.0.1:8080/) and enter 21. The browser checks the input and sends a request. The server validates it again and returns 42. Stop the server with Ctrl+C. The first build generates Cargo.lock. Keep it for reproducible builds.

## Run Pressroom

From the repository root, try the [print estimator](../examples/pressroom).

```sh
gran check examples/pressroom --locked --json
gran build examples/pressroom --locked
gran serve examples/pressroom --locked --port 8080
```

Open [Pressroom](http://127.0.0.1:8080/). Ten black ink posters cost $32. Select full color and submit 10 again for $62. Choose **Check paper stock** to fetch the current limit. This demo estimates prices with a fixed setup fee and a per-copy rate. It has no inventory database or checkout.

For a WASI build, install the wasm32-wasip1 Rust target and Node.js 24, then use `gran serve examples/pressroom --wasm --locked --port 8080`. The WASI host creates a fresh instance per request. SQLite and async services still require a native build.

## Project layout

| File | Role |
| --- | --- |
| [Cargo.toml](../examples/pressroom/Cargo.toml) | Enable both `web = true` and `fullstack = true` in `[package.metadata.gran]`. |
| [shared.gran](../examples/pressroom/shared.gran) | Declare flat records and validation functions visible to both targets. |
| [client.gran](../examples/pressroom/client.gran) | Render the view in `main` and handle actions and replies in `update`. |
| [client.css](../examples/pressroom/client.css) | Optional stylesheet. |
| [main.gran](../examples/pressroom/main.gran) | Call the generated `client()` router, register handlers and serve the app. Keep pricing, credentials and server imports here. |

The unified build embeds the page at `/`, the script at `/_gran/client.js` and the stylesheet at `/_gran/client.css`. Leave these GET routes free. The HTTP host keeps its same-origin content policy. Run the compiled native executable without a separate asset directory. Rebuild and restart after edits. Use `GRAN_ADDR` to set the native executable's listening address.

The compiler checks the combined client and shared sources as Core, verifies the instructions and emits JavaScript. It also compiles shared declarations alongside the server. Use the common language subset for validation. A function that takes a record by value consumes it on the server, so extract any fields you need first. The Core client constructs records positionally in declaration order. Server code uses named fields.

Only the two designated input files enter the client compilation. Both disallow module imports and together may occupy at most 64 KiB. The source map contains both files. Treat everything in them and in CSS as public. Server-only dependencies belong in the server. Shared records support Int, Bool and String fields. Nested records, collections and floating-point fields are unsupported.

## Request and response contract

For the following record, the generated server methods are `Order::read(req)` and `order.reply(status)`.

```gran
struct Order { copies: Int, color: Bool }
```

The wire representation is a JSON object with exactly the declared keys. Strings and booleans use their JSON equivalents. Int uses a canonical signed decimal **string** so even a 64-bit value survives JavaScript transport. No plus sign, leading zeros, negative zero or exponent is accepted.

```sh
curl -H 'Content-Type: application/json' -d '{"copies":"10","color":true}' http://127.0.0.1:8080/api/quote
curl http://127.0.0.1:8080/api/stock
```

Expect `{"service":"Full color","total":"62"}` and `{"available":"500"}`. The server decoder returns an error response for invalid JSON (400), unsupported content type (415), or mismatched fields (422). A valid record can still violate a business rule. Always call the shared validator in the handler before performing work. Pressroom returns 422 for quantities outside 1–500, even for direct HTTP clients.

| Client call inside update | Behavior |
| --- | --- |
| `ui::int(value)` | Parse canonical decimal text into `Result<Int, String>`. |
| `ui::post(order, "/api/quote", "quote")` | Serialize a shared record and send JSON. |
| `ui::fetch("/api/stock", "stock")` | Send a GET request. |
| `ui::decode(Quote(0, ""), value)` | Use the first argument as the record type and return `Result<Quote, String>`. The placeholder values are ignored. |

Requests start after a successful update and render. A successful JSON response triggers `update(action, body)`. Decode the body and match both outcomes. A transport error, timeout, unexpected content type or unsuccessful HTTP status triggers `update(action + ":error", message)`. For example, handle `quote:error` for the quote request. The runtime accepts local absolute paths, blocks redirects and times out after 15 seconds. When requests reuse an action, only the latest pending response is delivered. Cancelling the client request cannot undo server writes.

Route strings and action names are checked at runtime. Changing a route on one side requires updating the other. Browser state uses local storage, so avoid storing confidential data there.

## Verify a change

Run `cargo test --release --locked --test native fullstack` against the native host, then repeat with `GRAN_TARGET=wasm`. These tests exercise live HTTP, direct invalid submissions, module isolation and a changed validator in a generated project.

For browser coverage on Linux, run the following from the repository root with Chrome installed.

```sh
npm install --prefix target/browser-test --ignore-scripts playwright-core@1.66.1
app="$(gran build examples/pressroom --wasm --locked)"
NODE_PATH="$PWD/target/browser-test/node_modules" CHROME="$(command -v google-chrome)" node tests/fullstack.cjs "$app"
```

The [browser test](../tests/fullstack.cjs) starts a temporary local WASI server, checks that invalid input sends no request, verifies both prices and stock, then simulates a mismatched response and HTTP 503.
