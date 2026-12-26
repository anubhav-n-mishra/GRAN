# Native services in GRAN

Use the **1.0.0-testing.0 (freestanding)** compiler on Linux x86-64. Windows x64 remains a [development target under review](windows-investigation.md). These examples assume `gran` is on PATH and the working directory contains `examples`. Use fresh output names. In PowerShell add `.exe` to output names and launch them with `.\`. The public beta.1 does not include this runtime.

## Choose a deployment model

| Application | What to ship or provision |
| --- | --- |
| GRAN SQL, local key-value database, CPU workers, loopback HTTP or WebSockets | The target executable. Allow writes to a separate directory for persistent data. GRAN supplies the WebSocket opening digest. |
| SQLite | The executable and access to WinSQLite on Windows or `libsqlite3.so.0` on Linux. Build for the target Linux loader. No SQLite headers, object file or compiler are needed. |
| Redis | A separate trusted Redis or Valkey server on IPv4 loopback. The GRAN client implements RESP2 directly. |
| HTTP by hostname, HTTPS or uncached HTTPS dependencies | Windows uses Winsock, system entropy and Windows root certificates. Linux uses a libc resolver, a matching loader, a PEM trust bundle and executable private storage under `/tmp`. There is no curl command, shell or C compiler invocation. |
| Native HTTPS listener | Full or standalone x64 build with an RSA certificate chain and key. The server operates in process. |
| Local dashboard | The executable plus a JavaScript-capable browser for the interface. The server and protocol handlers run as native GRAN code. |

The freestanding compiler and ordinary applications do not load the old C runtime or a `.grt` file. SQLite and the Linux client resolver still use system libraries. [Standalone mode](freestanding.md#exclude-optional-system-libraries) omits both providers. Choose [GRAN SQL](gran-sql.md) for related tables, joins and cross-table transactions or `kv` for a map. Use a verified package cache to keep builds offline. No dependency is installed silently.

## Store data without a database engine

~~~sh
gran build examples/portable_counter.gran -o counter
./counter
./counter
~~~

From a clean directory the two runs print `1` and `2`. Open `counter.json` to see the saved value. The file is relative to the working directory. Keep it outside the compiler installation. The example uses a transaction for one counter increment.

| Call | Behavior |
| --- | --- |
| `kv::begin(path)` | Returns a transaction over a snapshot. A missing file starts empty. Invalid data fails before any write. |
| `kv::get(tx,key)` | Returns `Result<Option<Str>,String>`. `None` means absent. `Some("")` is a stored empty string. |
| `kv::set(tx,key,value)` | Adds or replaces a text value in the transaction. |
| `kv::delete(tx,key)` | Returns whether a value existed. |
| `kv::commit(tx)` | Rechecks the snapshot and replaces the file through a sibling temporary file. Success closes the transaction. |
| `kv::rollback(tx)` | Closes the transaction without writing. Reopen to read current data. |

GRAN stores a UTF-8 JSON object under `gran-kv-1`. Keys are 1–1,024 bytes. A transaction can track 10,000 distinct keys, including deleted keys. The serialized database is limited to 1 MiB. Use a trusted directory and one writer. A comparison detects changes made before the final check, but comparison and replacement are separate operations. There is no interprocess lock, journal, fsync guarantee or encryption. Do not edit the transaction table directly. For concurrent writers or larger datasets use SQLite.

## Run the SQLite REST API

~~~sh
gran build examples/portable_tasks.gran -o tasks
./tasks 8081 tasks.sqlite3 requests.log
~~~

Use a second terminal. The following commands use curl as a test client only.

~~~sh
curl -i -H 'Content-Type: application/json' --data '{"title":"Check stock"}' http://127.0.0.1:8081/tasks
curl -i http://127.0.0.1:8081/tasks
~~~

Expect HTTP 201 followed by a list containing the new task. Stop with Ctrl+C and restart with the same database path. The task should still be present. The log argument is optional.

`sqlite::open` returns a handle. Use `sqlite::integer`, `sqlite::text` or `sqlite::null` to bind values to anonymous `?` placeholders in order. Never concatenate user data into SQL. Use `exec` for commands and `query` for rows. The result stores text, including exact signed integer strings. Check `is_null` before reading nullable fields. Use distinct column names and convert binary expressions in SQL. Finalize a transaction with `commit` or `rollback` and close each handle.

The runtime allows 16 database handles, 256 columns, 256 parameters, 10,000 rows, 65,536 cells and a 4 MiB key/value budget per result. It rejects multiple statements, numbered parameters, BLOB results, invalid UTF-8 and embedded NUL. SQLite calls can block the scheduler.

On Linux inspect the application with `readelf -l ./tasks` and `readelf -d ./tasks`. A musl-only Linux build host selects `/lib/ld-musl-x86_64.so.1`. Other hosts, including Windows cross-builds, select `/lib64/ld-linux-x86-64.so.2`. Rebuild on the destination when these loaders differ. A missing loader may appear as a file-not-found error even if the executable exists.

## Exercise live HTTP and WebSockets

~~~sh
gran build examples/portable_live.gran -o live
./live 8080
~~~

Open [the live dashboard](http://127.0.0.1:8080/). Send a Unicode message while the event counter is running. Expect an echo, five separate ticks and a completion indicator. Stop with Ctrl+C. The local server has no authentication or origin policy. Do not expose it publicly or put sensitive operations behind the sample routes.

- `server::poll` returns an empty table on timeout. Check `server::ready`. Partial requests retain their own buffers so other clients can progress. Dispatch exactly one reply, upgrade or stream per request.
- For streaming, call `server::begin_stream`, then `server::chunk` for each nonempty string, then `server::end_stream`. A successful write means the runtime accepted the bytes. It drains pending output during polling and scheduler turns. Keep polling and yield between large chunks. A full queue or expired write can close the connection.
- Accept `ws::requested` only on intended routes. Read `server::body` on `ws::message`, send with `ws::send` and release application state on `ws::closed`. The server supports masked client frames, fragmented text, ping, pong and close. Binary messages receive close code 1003.
- The 64 connection slots are shared between incoming peers, queued replies, outgoing jobs, Redis and downloads. Request headers are limited to 32 KiB and bodies to 64 KiB. The request deadline is five seconds. Pending replies and inactive HTTP streams expire after 30 seconds while polling. WebSocket messages are limited to 1 MiB.

## Make requests and fetch packages

Run the dashboard above and open another terminal in the checkout. The [async client](../examples/portable_async_client.gran) starts two requests before awaiting either one.

~~~sh
gran build --standalone examples/portable_async_client.gran -o client
./client http://127.0.0.1:8080
~~~

Expect `Health {"ok":true}` and `Home status 200`. Change the port to match your listener.

| API | How to use it |
| --- | --- |
| `async_io::get(url)`, `post(url,body)`, `put_json(url,body)`, `patch(url,body)`, `delete(url)` | Keep the tasks, then await their results. The default deadline is 15 seconds. Inspect `http::status` and `http::body` even for 4xx and 5xx responses. |
| `async_io::request(method,url,body,seconds)` | Choose a deadline of 1–120 seconds. Use uppercase methods, an empty body for GET and DELETE, and text for JSON uploads. |
| `network::start(method,url,body,seconds)` | Keep the ID. Poll with `network::poll` and check `network::ready`. Completion consumes the handle. Use `network::cancel` to abandon it. `network::wait` and `http::request` block the caller. |
| `http_stream::open(url,seconds)` | Repeatedly `await http_stream::read(id)` for up to 16 KiB of raw bytes. Only a successful empty read means EOF. Non-2xx responses fail. Use `http_stream::cancel` if stopping early. |

Plain IPv4 and bracketed IPv6 HTTP use nonblocking socket connect, write and read operations. Server listeners remain IPv4 loopback only. The full profile accepts ASCII hostnames and HTTPS using GRAN HTTP/1.1 and TLS on both systems. Specify a port or use 80 for HTTP and 443 for HTTPS. Use `http://[::1]:8080/` for an IPv6 peer. Compressed and expanded hexadecimal addresses are supported. Mixed dotted forms, scope IDs, credentials in URLs, fragments and automatic redirects are unsupported. Text requests and buffered responses are limited to 8 MiB. Encode spaces and other reserved URL characters. Use verified HTTPS for private or remote data.

On Linux each DNS/TLS job sets up a private directory under `/tmp`, including the URL and request body, and launches a transport process. Setup performs local file operations synchronously. The network transfer runs separately. When DNS returns several addresses, each non-final connection attempt receives at most 1.5 seconds and half the remaining timeout. After a connection is established, GRAN never replays the request against another address. Normal completion, failure and explicit cancellation clean up the files. An abrupt process exit can leave files behind. On Windows a cancelled worker can occupy a slot until its outstanding resolver or socket operation returns. Avoid starting more than 64 simultaneous connections. Cancel unused handles explicitly.

For [offline package import](freestanding.md#import-packages-offline) run `gran fetch PROJECT --from DIRECTORY`. For online dependencies run `gran fetch PROJECT`, `gran lock PROJECT`, review the lock and run `gran test PROJECT`. Fetch checks the HTTPS response, a 1 MiB limit, UTF-8 and the manifest SHA-256 before caching. Copy `.gran/packages` and `gran.lock` without changing line endings for use offline. The embedded helper selects the Linux loader at request time and uses musl on musl-only systems. The full client accepts `GRAN_CA_BUNDLE` for a trusted PEM file. It also accepts `CURL_CA_BUNDLE` for compatibility when the GRAN setting is absent. Check the trust store, loader and `/tmp` mount if fetching fails. Never disable certificate checks.

## Fetch an HTTPS resource

Use the **full freestanding compiler** and a server you trust. The example prints the status and UTF-8 body. Replace the URL with a real endpoint that serves HTTP/1.1.

~~~sh
gran build examples/portable_https.gran -o read-page
./read-page https://example.com/
~~~

The [HTTPS example](../examples/portable_https.gran) uses `async_io::get`. For binary responses use `http_stream`. For a synchronous request use `http::get`. A redirect returns its original status and body. GRAN does not follow it or silently downgrade to plain HTTP. The client offers only HTTP/1.1 through ALPN. It does not add authorization or use a proxy from the environment.

On both targets, GRAN constructs requests and decodes HTTP/1.1 status, headers, fixed-length responses, ordinary chunked bodies and streams. GRAN resolves DNS through the system resolver and connects the socket. GRAN manages the TLS 1.3 or 1.2 handshake and record layer. The [GRAN certificate verifier](#certificate-validation) checks the chain and peer identity against the local trust roots or the configured bundle. GRAN checks certificate usage and sends SNI only for DNS names. A truncated response fails. Chunk extensions and trailers are unsupported. Configure a custom trust root only for a trusted service, for example `GRAN_CA_BUNDLE=/path/to/ca.pem ./read-page https://localhost:8443/`. The command changes trust for that invocation only.

The Windows build runs a Winsock worker with a private allocation arena and a 16 KiB response buffer. Windows loopback and public package download tests passed locally. The release hold remains in place. Use the full profile for outbound HTTPS or import verified dependencies offline. Use `server::listen` for plain HTTP or `https::listen` for a TLS listener in either profile.

## Serve HTTPS on loopback

**Experimental TLS 1.3 and 1.2.** Use test data until the protocol implementation has passed independent security review. Both compiler profiles emit native Linux and Windows x64 listeners. The Windows implementation passed local runtime tests. Observe the [Windows release hold](windows-investigation.md).

GRAN implements the TLS handshake, hashing, key exchange, signing and encrypted records. The full HTTPS client uses the same protocol and its own [certificate validator](../selfhost/bare/x509.gran). The runtime requests entropy from the operating system and selects accelerated AES-GCM only when AES-NI and PCLMULQDQ are both available. Older x64 CPUs automatically use slower GRAN software operations. No Mbed Crypto, Mbed X.509, GnuTLS or OpenSSL library is needed for these native applications.

Use either compiler profile for the listener. For a Linux client, use the full profile and install the distribution's `ca-certificates` package for public sites. The bundled example uses a temporary test identity and process-local trust.

Provide a PEM chain with the RSA leaf first and the matching unencrypted PKCS#8 key (`BEGIN PRIVATE KEY`). Use 2048–8192 bit RSA. The listener checks that the key can sign for the leaf. Clients must still verify trust, expiry and identity. Restrict key access to the service account and keep it outside source control. For this example the certificate must cover IP address `127.0.0.1`. To try it locally from a checkout, generate a one-day self-signed test identity in a fresh private directory. Only the optional fixture generation step uses Node.

~~~sh
identity=$(mktemp -d)
node -e 'require("./tests/tls-fixture.cjs")(process.argv[1])' "$identity"
gran build --standalone examples/portable_secure.gran -o secure
gran build examples/portable_https.gran -o read-page
./secure "$identity/cert.pem" "$identity/key.pem" 8443 &
service=$!
# Wait for the listener URL before running the client.
GRAN_CA_BUNDLE="$identity/cert.pem" ./read-page https://127.0.0.1:8443/stream
kill "$service"
~~~

The [server example](../examples/portable_secure.gran) prints its URL on startup. The [client](../examples/portable_https.gran) prints `200` and `hello GRAN`. Delete the temporary identity after testing. Never install its certificate in global trust. For an existing service identity, replace the certificate and key paths and point the client at the issuing CA if it is private.

| Call or route | Behavior |
| --- | --- |
| `https::listen(port, chain, key)` | Returns `Result<Int,String>`. Use port 0 for a free port. Bad paths, key mismatches and bind failures return an error before any requests are accepted. |
| `server::poll(ms)` or `async_io::next_request()` | Advances handshakes, requests and queued replies. Keep polling while output drains. |
| `https::version(req)` | Returns the negotiated version on an HTTP request, for example `TLS1.3`. A request header cannot set this value. |
| `GET /`, `GET /stream`, `POST /echo` | Return the negotiated TLS version, two HTTP chunks or the UTF-8 body. Other paths return 404. |
| `server::stop()` | Closes active peers and releases credentials. Bind again to load a replacement identity. |

The listener prefers TLS 1.3, accepts the TLS 1.2 profile below and advertises HTTP/1.1 through ALPN. Plaintext and failed handshakes are closed. Each peer gets five seconds to complete its handshake, then five seconds to send a request. The 64 connection slots are shared with other network operations. HTTP request bodies are limited to 64 KiB. The listener binds only to IPv4 loopback and supports one certificate chain per process. It does not provide client certificate authentication, HTTP/2, automatic certificate renewal or public binding. Applications still need authorization checks.

### Certificate validation

The full client accepts an ordered, leaf-first chain of up to 16 X.509 v3 certificates. It checks validity against the OS clock and matches the requested DNS name or IP address against the corresponding subject alternative name. DNS wildcards cover one complete leftmost label. The common name is never a fallback.

The issuer and subject names must match as encoded. Each issuer must be a CA. GRAN checks path lengths, signing permissions and extended key usage when present. It verifies RSA PKCS#1 v1.5 or ECDSA issuer signatures using SHA-256, SHA-384 or SHA-512 within its supported key profile. Before following another peer-supplied issuer, GRAN attempts to verify the current certificate against a local anchor. This handles extra cross-certificates without trusting a subject name alone. An exact certificate from the trust bundle can also terminate the path. This includes an explicitly trusted test leaf, which still needs a valid identity, usage and dates.

Linux defaults to `/etc/ssl/certs/ca-certificates.crt`. Windows reads DER certificates from the system `ROOT` store through Crypt32. GRAN applies its own limited path checks. Windows automatic root updates, per-root policy, enterprise restrictions and the system disallowed list are outside this verifier. Use an explicit trusted bundle when those policies matter. `GRAN_CA_BUNDLE` replaces the defaults for that process. Only PEM certificate blocks and whitespace are accepted, up to 4 MiB and 2,048 entries. A missing or malformed file fails the request. GRAN rejects unknown critical extensions and unsupported name or policy constraints. Supply the intermediates in order. GRAN does not fetch or reorder them.

### Certificate revocation

**Revocation checking is opt-in.** The full client and package fetcher support two mutually exclusive settings. With neither set, GRAN checks the chain and service identity without contacting distribution points. A directly pinned leaf cannot supply an issuer path and is rejected in either revocation mode.

#### Automatic online checks

Set `GRAN_CRL_ORIGINS` to a comma-separated list of trusted HTTP origins, with no spaces or trailing slashes. Replace the example origins with the exact scheme, host and optional port used by your CA. Authorize only dedicated CRL endpoints that are safe to contact from your network. The CA sees requests for these lists.

~~~sh
GRAN_CRL_ORIGINS=http://crl.example.org,http://root.example.org ./read-page https://service.example.org/
~~~

On Windows, set the same variable for the current PowerShell session.

~~~powershell
$env:GRAN_CRL_ORIGINS = 'http://crl.example.org,http://root.example.org'
.\read-page.exe https://service.example.org/
~~~

After checking the chain and TLS peer proof, GRAN reads the signed distribution points and checks every non-anchor certificate before sending application data. It fetches a fresh DER CRL from the first authorized HTTP URL for each certificate. Authentication comes from the issuer signature. HTTP avoids recursive TLS validation. No redirects, alternate retries, caching or application credentials are used. The endpoint can still observe or interrupt the request or replay a list within its validity period.

Missing points, unauthorized origins, timeouts, non-200 replies, invalid signatures, stale lists or revoked serials stop the request. The existing request deadline covers the lookups. Limits are eight non-anchor certificates, 2 MiB per response body and 4 MiB total. Only complete direct lists with full-name URI distribution points are supported. Test your CA before enabling this policy. The [loopback tests](../tests/https.mjs) use ephemeral issuers and require no global trust changes.

#### Local checks

Use `GRAN_CRL_BUNDLE` for a local file. Set it to a file containing fresh, complete, direct PEM lists labeled `BEGIN X509 CRL`. Obtain them from the issuing CAs through a trusted channel. For a service with a leaf, intermediate and root, provide the intermediate’s list for the leaf and the root’s list for the intermediate. Use the full client example above with both settings.

~~~sh
GRAN_CA_BUNDLE=/path/to/roots.pem GRAN_CRL_BUNDLE=/path/to/lists.pem ./read-page https://localhost:8443/
~~~

Each non-anchor certificate needs exactly one matching list. GRAN checks the encoded issuer, signing key and CRL signing permission, signature, `thisUpdate`, required `nextUpdate` and serial numbers. Missing coverage, duplicate issuer lists, unsupported extensions, bad signatures, expired lists and revoked certificates block HTTP data. The file limit is 4 MiB and 64 lists. Keep clocks synchronized and replace the file before the earliest expiry. Neither mode queries OCSP, checks stapled responses, merges delta lists or supports indirect or scoped CRLs.

### Compatibility and diagnostics

* TLS 1.3 uses `TLS_AES_128_GCM_SHA256` with fresh P-256 shares. TLS 1.2 requires P-256, ECDHE, AES-128-GCM, SHA-256, extended master secret and secure renegotiation signaling. GRAN never retries a failed connection at a lower version. Unsupported groups and HTTP/2-only peers fail.
* The listener uses RSA-PSS/SHA-256 for both versions. The client also accepts ECDSA P-256/SHA-256. TLS 1.2 peers that only sign key exchanges with RSA PKCS#1 v1.5 cannot connect.
* Sessions use a full handshake for each connection. There is no resumption, early data, client authentication or post-handshake key update. Use short-lived connections. The client ignores session tickets.
* On a key error check the PEM labels, key size, leaf order, file access and key match. On a connection error check TLS version, certificate names, system time and CA bundle. An IP address needs the corresponding IP subject alternative name. Keep certificate verification enabled.
* Cross-build the Windows example from a trusted full Linux compiler with `gran build --windows-x64 examples/portable_secure.gran -o secure.exe`. The [server fixture](../tests/tls-server.mjs) uses a temporary test identity and a Node client on each supported host. See the [local results](verification.md) before evaluating these development builds.

## Map independent CPU work

~~~sh
gran build examples/portable_workers.gran -o workers
./workers
~~~

Expect `5`, `17`, `37` and `65` on separate lines. `parallel::map` accepts an integer list, an arithmetic closure and a worker count from 1 to 32. Results retain input order. One partition runs on the caller. Additional partitions use Windows threads or Linux child processes with a shared result mapping. All workers finish before the function returns. The callback can read integer captures. It cannot allocate managed objects or perform I/O. Choose one worker for very small inputs. The cooperative async scheduler remains single-threaded.

## Try Redis

With a disposable local Redis instance on port 6379, choose an unused key and run the following example. It writes and removes that key.

~~~sh
gran build examples/portable_redis.gran -o redis-example
./redis-example 6379 gran-demo-unused-key
~~~

Expect `true`. Each GET, SET or DEL uses a separate loopback connection. Missing keys and empty strings are distinct. The client supports UTF-8 text up to 1 MiB and preserves CRLF inside values. It does not negotiate TLS or authentication.


For freestanding builds, `async_redis::get`, `async_redis::set` and `async_redis::delete` return tasks with the same results as the synchronous calls. Start independent reads together. Await a write before a read that depends on it. Connections share the HTTP scheduler and a five-second deadline per exchange. See the [concurrent Redis test](../tests/async-redis.gran).
