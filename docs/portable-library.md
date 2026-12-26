# GRAN portable standard library

**Runtime scope.** Freestanding programs can use local HTTP, outbound HTTPS, a GRAN key-value store, SQLite and Redis. Check the [native service requirements](native-services.md) for OS libraries, examples and limits. The commands below describe the hosted toolchain.

Use these modules with the [self-hosted compiler](selfhost.md). A qualified call such as `json::parse(text)` loads the bundled GRAN source automatically. No package install, explicit import or Rust toolchain is needed. Both the native and JavaScript compilers check the module and include it in the generated program. A local module or record with the same name takes precedence. Avoid shadowing a dependency such as `strings` when using other bundled modules.

For file streams, SQLite, HTTP servers and concurrent clients, see [portable services](portable-services.md). For tasks, awaitable HTTP calls, streamed downloads, chunked replies and WebSocket events, see [async programs](portable-async.md). These operations require a native or Node target.

## First run

Run these from the checkout or the unpacked portable kit. Use a fresh name for each compiler output.

~~~sh
node selfhost/seed.cjs run examples/portable_std.gran
node selfhost/seed.cjs run examples/portable_data.gran
node selfhost/seed.cjs build --js examples/portable_files.gran -o records.cjs
node records.cjs path/to/your.csv
node selfhost/seed.cjs build --web examples/portable_web.gran -o preview.html
~~~

The [JSON to CSV example](../examples/portable_data.gran) keeps the price spelling and quotes the embedded comma. It prints the following three records.

~~~text
item,price
"tea, green",2.50
coffee,3
~~~

The [record counter](../examples/portable_files.gran) reads the file you pass to it. Replace the sample path with your own CSV. Open the [browser example](../examples/portable_web.gran) output locally. To generate a standalone executable, use `build --native` and give the output a .exe suffix on Windows. Rebuild existing applications to use the library.

## Values and errors

Portable code uses `Str`, `Int`, `List<Int>`, `Table` and `Result<T, String>`. Unwrap a result with `match`, or use `?` on a local binding in a function returning a result. The compiler checks call signatures. A table is a shared handle. Keep the representation private to the module that created it. The compiler cannot distinguish a graph table from a CSV table or validate a table modified with raw `put`.

~~~gran
fn total(path: Str) -> Result<Int, String> {
    let source = files::read(path)?;
    let data = csv::parse(source)?;
    var i = 1;
    var values = [];
    while i < csv::rows(data) {
        let amount = numbers::integer(csv::get(data,i,1))?;
        values = append(values,amount);
        i += 1;
    }
    return lists::sum(values);
}
fn main() {
    match total(argument(1)) {
        Ok(amount) => { print(amount); },
        Err(message) => { fail(message); }
    }
}
~~~

This sums the second column of a CSV with a header and integer amounts. Pass the file path to the built program. An invalid integer, unreadable file or malformed CSV stops the calculation with an error.

## JSON and CSV

[JSON](../selfhost/std/json.gran) and [CSV](../selfhost/std/csv.gran) work on all three targets. Both `parse(source)` calls return a result holding a table. Both `stringify(table)` calls return a result holding text. Errors include the format and one-based line and byte column. CRLF counts as one line ending. Inputs are whole strings in memory.

### JSON documents

- Node 0 is the root. `json::kind(doc,id)` returns `object`, `array`, `string`, `number`, `bool` or `null`. `json::value(doc,id)` returns decoded string content or a scalar token. Check the kind to distinguish an empty string from a container or missing node.
- `get(doc,id,key)` and `at(doc,id,index)` return a child ID or -1. `size(doc,id)` gives the child count. `keyAt(doc,id,index)` follows input order. Array indices start at zero.
- `setString(doc,id,text)` replaces a string node and returns a success flag. Start with `json::parse("{}")` or `json::parse("[]")` to build a document. `add(doc,parent,key,tag,text)` returns a result holding the child ID. The key is ignored for arrays. Supply a valid scalar token for a number, boolean or null. Use empty text for containers.
- Serialization sorts object keys by UTF-8 bytes and preserves the original number tokens, including exponents and trailing zeros. `quote(text)` returns a quoted JSON string. The parser rejects duplicate decoded keys, invalid escapes, unpaired surrogates, extra input and more than 64 nested containers. GRAN text cannot contain NUL, including a decoded JSON `\u0000`.

### CSV records

- Use `csv::rows(t)`, `csv::columns(t,row)` and `csv::get(t,row,col)`. Indices start at zero. An absent field reads as empty text. Check the width when absence matters.
- Start with `dictionary()` for an empty table. `csv::set(t,row,col,value)` replaces a field or appends the next field or row. It returns false for gaps or negative indices.
- Headers are ordinary records. Widths may vary. Empty input means zero rows. A blank record has one empty field. Read CR, LF and CRLF separators. Quoted fields preserve line endings and doubled quotes. Output uses CRLF between records, doubles embedded quotes and quotes empty fields.

## Files and console

These modules require a native or Node program. `check` resolves types without performing application I/O. Code executes with the caller's file permissions.

| Call | Behavior |
|---|---|
| `files::read(path)`, `read_lines(path)` | Read UTF-8 text or a vector of lines. Invalid UTF-8 and NUL return errors. |
| `files::write(path,text)`, `append(path,text)` | Create or replace, or create or extend. Return `Ok(true)` on success. Writes are not atomic. The compiler's existing `saveText` still refuses to overwrite a file. |
| `files::read_bytes(path)`, `write_bytes(path,xs)`, `append_bytes(path,xs)` | Binary I/O using integer lists. Every byte is checked against 0 through 255 before opening a file for writing. |
| `files::entries(directory)` | Return sorted, directory-prefixed paths as a text vector. No recursion. |
| `console::arguments()`, `has(args,name)`, `option(args,name)` | Exclude the executable name. Options accept `--key value` and `--key=value`. Scanning stops at `--`. |
| `console::stdin_text()`, `error(message)` | Read the whole input stream as a text result or write a message to standard error. |

See the [files](../selfhost/std/files.gran) and [console](../selfhost/std/console.gran) sources. Text vectors are tables. Use `strings::size`, `strings::get`, `strings::push` and `strings::join`.

## HTTP client

Build the [client](../examples/portable_http.gran) and supply a trusted URL. For example, with a service listening on port 8080 run the following.

~~~sh
node selfhost/seed.cjs build --js examples/portable_http.gran -o client.cjs
node client.cjs http://127.0.0.1:8080/
~~~

[HTTP](../selfhost/std/http.gran) uses the curl executable at runtime. Use a recent curl on PATH on Unix or the Windows system curl.exe. No URL is fetched during compilation. The synchronous host launches curl directly with separate arguments, disables curl configuration files and globbing, keeps normal TLS verification and does not follow redirects. Curl's proxy environment still applies. Keep secrets out of URLs and validate destinations before accepting user input.

- `http::get(url)`, `post(url,body)`, `put_json(url,body)` and `delete(url)` use 15 seconds. `request(method,url,body,seconds)` also accepts PATCH and timeouts from 1 to 120 seconds. GET and DELETE require an empty body. POST, PUT and PATCH send text as application/json.
- A completed exchange returns a table. Use `http::status(response)` and `http::body(response)`. A 404 or 500 is a completed response. Connection errors, invalid schemes, timeouts, missing curl, invalid UTF-8, NUL and responses over 8 MiB return errors.
- The native adapter uses temporary streams for the request and response. The size limit applies to returned text. Older curl versions may buffer a larger unknown-length transfer before the runtime rejects it. Use `network::start` for concurrent requests and `server::listen` for a local listener. Raw sockets and custom HTTP headers remain outside the public API.

## Text, numbers and collections

| Module | Operations and conventions |
|---|---|
| [strings](../selfhost/std/strings.gran) | `length`, `at`, `slice` and `reverse` use Unicode scalars. Slice ends are exclusive. `find` returns a byte offset or -1. `trim`, `blank` and `words` recognize Unicode whitespace. `upper` and `lower` convert ASCII letters only. Also `lines`, `split`, `join`, `before`, `after`, `replace` and `count`. |
| [numbers](../selfhost/std/numbers.gran) | Checked `integer`, finite `decimal`, inclusive `between`, unsigned `gcd`, signed `hex` and nonnegative `from_hex` with an optional 0x prefix. |
| [lists](../selfhost/std/lists.gran) | Integer `sorted`, stable `unique`, `frequencies` keyed by decimal text, checked `sum`, floating `mean` and `median`. Empty statistics return errors. |
| [algorithms](../selfhost/std/algorithms.gran) | Sorted integer `lower_bound`, `upper_bound`, `binary_search` returning the first index or -1, strict `lis_length`, overlapping `find_all` and Unicode scalar `edit_distance`. |
| [structures](../selfhost/std/structures.gran) | `disjoint_set(n)`, `union`, `find`, `components` and `component_size`. Integer sum `segment_tree(xs)` with point `update` and half-open `query`. Use nonnegative sizes. Sums must fit Int. |
| [graphs](../selfhost/std/graphs.gran) | Directed `new(n)`, `add_edge(g,from,to,weight)`, `bfs`, `dfs`, `topological_sort` and `shortest_path`. Vertices start at zero. Dijkstra uses nonnegative Int weights and a linear minimum scan. Its result is a text vector of vertices with a decimal `cost` key. Unreachable or unrepresentable paths return an error. |

The [standard example](../examples/portable_std.gran) and [test program](../tests/standard.gran) show these APIs together. The portable profile has no closures, generic record containers or Rust borrowing syntax. Existing preview code using those features still needs the preview compiler.

Use `strings::pad_left(text,width,fill)` or `strings::pad_right(text,width,fill)` with a single Unicode scalar as the fill string. The width counts scalars. A longer fill string repeats once per missing scalar.

## Verify

With Node and curl, run `node scripts/bootstrap.mjs --js-only` and `node tests/standard.cjs --js-only`. For the full suite add GCC, omit the JS-only flags and also run `node tests/portable.cjs`. The [integration suite](../tests/standard.cjs) uses a temporary directory and a loopback HTTP fixture. It compares generated C and JS from both compiler drivers and checks exact serialized data, malformed inputs, failed I/O and network behavior.
