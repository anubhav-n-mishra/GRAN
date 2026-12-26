# Writing GRAN

## Self-hosted syntax

Save this as `laps.gran` and run `gran run laps.gran`. It prints `9`. Change the input to an empty list inside `main` using `let xs: List<Int> = [];` to exercise the error arm.

~~~gran
fn total(xs: List<Int>) -> Result<Int,String> {
    if len(xs) == 0 { return Err("no laps"); }
    var i = 0;
    var sum = 0;
    while i < len(xs) {
        sum += xs[i];
        i += 1;
    }
    return Ok(sum);
}

fn main() {
    let xs = [2, 3, 4];
    match total(xs) {
        Ok(n) => { print(n); },
        Err(message) => { print(message); }
    }
}
~~~

| Write | Meaning |
| --- | --- |
| `let label = "lap";` | Bind once. String lengths use UTF-8 bytes. |
| `var count: Int = 0;` | Permit reassignment within the type. Signed overflow traps. |
| `let next = append(xs, 5);` | Return a longer list. The original keeps its length. |
| `struct Lap { seconds: Int }` | Construct with `Lap(18)` and read `lap.seconds`. |
| `fn identity<T>(x: T) -> T { return x; }` | Infer one type argument from the first input. |
| `mod timing;` | Load sibling `timing.gran` and call `timing::total(xs)`. |
| `let data = files::read(path)?;` | Propagate an error in a compatible result-returning function. |
| `let value = await job;` | Resume an async function when its task completes. |

Use the [edition contract](docs/specification/gran-1.md) for precise types, expression precedence and matching. Continue with [library examples](docs/portable-library.md), [tasks](docs/portable-async.md) and [project layout](docs/first-app.md).

## Historical Rust preview syntax

The rest of this file describes the separate Cargo-based 0.4.1 compiler. Its classes, loops and library names can differ from the testing release.

For shared record types, validation functions and browser API calls, see the [full-stack guide](docs/fullstack.md).

For reactive components, events and routing in Core, see [Building a browser application](docs/browser.md).

This guide covers the Rust preview compiler. For direct x86-64 compilation and the reference machine, see the [Core 3 grammar and examples](docs/specification/core3.md).

## Start with a script

```gran
let name = "Ada";
var total: Int = 0;
for n in list[2, 3, 5] {
    total += n;
}
print(f"{name} scored {total}");
```

Top-level statements become the entry point. Alternatively, declare `fn main()` or `fn main() -> AppResult`. Mixing both is an error. Imported modules and library roots contain declarations only. Use semicolons after statements and braces around blocks. A final expression without a semicolon returns its value. Use `//` or nested `/* ... */` comments.

Bindings created with `let` are immutable. Use `var` or `let mut` for mutation. The compiler infers local types. Bare integer literals follow Rust inference and can default to `i32`. Annotate public interfaces, counters and persisted data explicitly.

| GRAN | Representation or behavior |
| --- | --- |
| `Int`, `Float`, `Bool` | Signed 64-bit integer, 64-bit float, boolean |
| `Text`, `&str` | Owned UTF-8 String, borrowed text slice |
| `text(value)`, `f"Hi {name}"` | Convert to owned text, interpolate named values using Rust formatting |
| `List<T>`, `list[1, 2]` | Growable Vec and its literal |
| `Map<K, V>`, `Set<T>` | Hash tables with `map!{"tea" => 3}` and `set![1, 2]` literals |
| `OrderedMap<K, V>`, `OrderedSet<T>` | B-tree collections with ordered keys |
| `Deque<T>`, `Heap<T>`, `LinkedList<T>` | Double-ended queue, max-heap and doubly linked list |
| `Option<T>` | `Some(value)` or `None` |
| `Result<T, E>` | `Ok(value)` or `Err(error)` |
| `AppResult<T>` | Result with a boxed Send + Sync error, default success type `()` |

Fixed arrays, tuples, slices, ranges, closures and iterators use Rust syntax. Use `print(value)` for a displayable value, `print("{:?}", items)` for debugging, and `print("{}: {}", label, count)` for formatting. A single ordinary string prints literally. The `f` prefix opts in to interpolation.

The compiler expands GRAN expressions inside `map!`, `set!`, `vec!`, `assert!`, `assert_eq!`, `assert_ne!` and their debug assertion variants. Other Rust macros receive their original tokens. Empty maps and sets may need type annotations. See the [collection guide](docs/algorithms.md) for lookup, ordering and performance.

```gran
let groups = map!{"odd" => list[1, 3], "even" => list[2, 4]};
let seen: Set<Int> = set![];
assert_eq!(groups["odd"], list[1, 3]);
assert!(seen.is_empty());
```

## Functions and errors

```gran
fn ratio(n: Float, d: Float) -> Result<Float, Text> {
    if d == 0.0 {
        return Err(text("division by zero"));
    }
    Ok(n / d)
}

fn main() -> AppResult {
    let value = ratio(42.0, 2.0)?;
    print(value);
    Ok(())
}
```

Functions use typed parameters and `-> Type` for a return value. Use `?` to propagate a compatible error and `match` to handle each case. Use `&&`, `||` and `!` for short-circuit boolean logic. `for item in collection`, `while`, `loop`, `break` and `continue` work as in Rust. Use `.checked_add()` and similar methods for recoverable arithmetic errors. Ordinary overflow checks stay enabled in the default release configuration.

Passing an owned value can move it. Borrow with `&value` for shared access or `&mut value` for exclusive mutation. Clone only when a separate owned copy is needed. The backend rejects uses after a move, dangling references and conflicting borrows.

## Classes and interfaces

```gran
interface Label {
    fn label(self) -> Text;
}

class Meter(value: Int) {
    fn add(mut self, delta: Int) {
        self.value += delta;
    }
}

impl Label for Meter {
    fn label(self) -> Text {
        let value = self.value;
        f"Reading: {value}"
    }
}

fn show(item: &dyn Label) {
    print(item.label());
}

var meter = Meter::new(1);
meter.add(3);
show(&meter);
```

A class has named fields, a generated `Type::new(...)` constructor in declaration order, and public methods by default. Fields and `private fn` methods are module-private. Export a class from its module with `pub class`. Class parameters accept inline trait bounds, including nested generic types and callbacks. Use `struct` and `impl` for custom construction, lifetime parameters and const generics.

```gran
class Best<T: Ord>(value: T) {
    fn offer(mut self, candidate: T) {
        if candidate > self.value { self.value = candidate; }
    }
    fn get(self) -> &T { &self.value }
}

fn twice<F: Fn(Int) -> Int>(f: F, x: Int) -> Int { f(f(x)) }

var best = Best::new(4);
best.offer(twice(|n| n + 1, 3));
print(best.get());
```

Method `self` borrows, `mut self` borrows exclusively. Explicit `&self` and `&mut self` work too. Use `self: Self` for a consuming receiver. A function without a receiver is associated with the type. An `interface` is a trait. Use `impl Interface for Type`, generic bounds or `&dyn Interface` for polymorphism. Share behavior through composition and trait defaults. There is no implementation inheritance or implicit null.

## Contracts and tests

```gran
fn clamp_low(n: Int, floor: Int) -> Int
    requires(floor >= 0)
    ensures(result >= floor)
{
    if n < floor { return floor; }
    n
}

test "below the floor" {
    assert_eq!(clamp_low(-1, 0), 0);
}
```

Multiple `requires(condition)` and `ensures(condition)` clauses are allowed on functions with bodies. A precondition runs on entry. Postconditions run on normal completion, including early `return` and propagated `?` errors. `result` is the returned value, including the full `Result` if applicable. In a postcondition, `old(expr)` clones the expression's value after the preconditions and before the body. Use read-only expressions and reserve the `__gran_` prefix for the compiler.

Failed checks panic in debug and release. Prefer `Result` for invalid user input. `gran check` checks the predicate types. It cannot prove predicates or run tests. Postconditions wrap a body in a closure or async block. Some borrowed return types, opaque `impl Trait` returns and captured mutable references may require rewriting. `old` inside a Rust macro is unsupported.

Run tests with `gran test` or `gran test --release`. Named tests map to Rust's test harness. Rust assertions and regular `#[test] fn` declarations also work.

## Modules and libraries

Use `mod name { ... }` to group declarations in the same file. Inline modules have their own namespace and prelude. Mark members `pub` to use them from outside the module. Inline modules can nest. Put file module declarations such as `mod pricing;` at file scope.

```gran
mod units {
    pub fn doubled(values: &[Int]) -> List<Int> {
        lists::map(values, |n| n * 2)
    }
}

assert_eq!(units::doubled(&[3, 5]), list[6, 10]);
```

In `main.gran`, write `mod pricing;` to compile `pricing.gran` beside the entry file. Import public declarations with `use pricing::Plan;`. A `mod tax;` declaration in `pricing.gran` looks in `pricing/tax.gran`. See [the API](examples/api/main.gran).

Create two sibling projects with `gran new math-kit --lib` and `gran new demo`. Append this table to `demo/Cargo.toml`.

```toml
[dependencies]
math-kit = { path = "../math-kit" }
```

Replace `demo/main.gran` with `print(math_kit::double(21));` and run `gran run demo`. GRAN translates local library sources reachable through ordinary `[dependencies]` path entries before Cargo builds. A library's own tests run via `gran test math-kit`. Generated Rust libraries use the Rust ABI and are tied to the target and toolchain.

Use the same Cargo table for Rust crates. Import their public APIs with `use crate_name::Item;`. Rust attributes, derive macros, generic functions, enum variants, `match`, `async fn` and `.await` are available within the supported declaration grammar. Async execution needs an executor. Libraries with native code, build scripts, procedural macros or OS-specific APIs may require additional tools and may be unavailable on WASI. The front end does not parse every Rust item or transform GRAN syntax inside macros.

## Built-in library

The prelude imports `args()` (excluding the program name), `input(prompt)`, `text` and the aliases above. `fs`, `env`, `io`, `path`, `time`, `sync` and `thread` expose Rust standard modules. Native examples include `fs::read_to_string(file)?`, `env::var("PORT")` and `thread::spawn(|| 42)`. The WASI host has limited OS support, including no general thread or socket support.

`split`, `words` and `join` are available without imports. Search `gran api` to see actual signatures and source locations. The following program prints `tea / coffee`.

```gran
let parts = split("tea,coffee,tea", ",");
let unique = lists::unique(&parts);
print(join(&unique, " / "));
```

| Module | Operations |
| --- | --- |
| [strings](granlang/strings.gran) | `split`, `words`, `lines`, `join`, `length`, `at`, `slice`, `reverse`, `trim`, `upper`, `lower`, `blank`, `before`, `after`, `replace`, `count`, `pad_left`, `pad_right` |
| [lists](granlang/lists.gran) | `map`, `filter`, `fold`, `zip`, `unique`, `frequencies`, `sorted`, `flatten`, `chunks`, `group_by`, `sum`, `mean`, `median` |
| [numbers](granlang/numbers.gran) | `integer`, `decimal`, `between`, `gcd`, `hex`, `from_hex` |
| [algorithms](granlang/algorithms.gran) | `lower_bound`, `upper_bound`, `binary_search`, `lis_length`, `edit_distance`, `find_all` |
| [structures](granlang/structures.gran) | `DisjointSet`, `SegmentTree` |
| [graphs](granlang/graphs.gran) | `Graph`, `GraphError`, breadth-first and depth-first traversal, topological sorting and shortest paths |
| [files](granlang/files.gran) | `read`, `read_lines`, `write`, `append`, `entries`, `read_bytes`, `write_bytes`, `append_bytes` |
| [console](granlang/console.gran) | `arguments`, `Arguments::has`, `Arguments::option`, `stdin_text`, `error` |

`split("a,,b,", ",")` preserves empty fields. An empty delimiter splits Unicode scalar values. `strings::slice` uses zero-based scalar indices and excludes the end. Invalid bounds return `None`. Combining characters remain distinct. Rust's `s.len()` counts UTF-8 bytes, and `s.split(",")` yields an iterator. `words` splits Unicode whitespace. `lists::unique` preserves first occurrence order, `sum` returns `None` on overflow and `mean` and `median` return `None` on empty input.

`lists::map` transforms borrowed elements and collects the results. `filter` clones matching elements in input order. `fold` passes an accumulator through the slice from left to right and returns its initial value for an empty slice. `zip` clones pairs up to the length of the shorter slice. See [transform.gran](examples/transform.gran) for a runnable example.

Use `files::read_bytes` to load arbitrary data as `List<u8>`. It reads the whole file into memory. `write_bytes` replaces the file and `append_bytes` creates or extends it. The byte APIs preserve the data exactly and return `io::Result`. The text APIs continue to read and write UTF-8.

File operations return `io::Result`. `write` replaces file contents, `append` creates or extends a file, and `entries` returns sorted paths. For WASI use forward slashes and paths relative to the launch directory. For console arguments, use `console::arguments().has("--help")` or bind the arguments to a local variable and call `options.option("--file")`. Options accept `--name=value` and `--name value`. See [the console starter](examples/console.gran).

## JSON and CSV

The examples in this section use the Rust-backed preview. For the self-hosted compiler, use the [portable JSON and CSV reference](docs/portable-library.md#json-and-csv).

Both modules are bundled with the compiler. Rebuild from this checkout to use them. Run `gran run examples/json_data.gran` and `gran run examples/csv_data.gran` for complete examples, or append `--wasm` to use WASI. Use `gran api json::` or `gran api csv::` to inspect signatures.

### JSON

```gran
let data = json::parse(r#"{"items":[true,null,42]}"#).unwrap();
let encoded = json::stringify(&data).unwrap();
assert_eq!(json::parse(&encoded).unwrap(), data);
print(encoded);
```

`json::parse(&str)` returns `Result<json::Value, ParseError>`. Match on `Null`, `Bool`, `String`, `Number`, `Array` or `Object` under `json::Value`. Objects use `OrderedMap<Text, Value>` and arrays use `List<Value>`. The [JSON example](examples/json_data.gran) updates a field before serializing it.

Numbers keep their exact input spelling. Use `n.as_str()` on a matched number and convert with `numbers::integer` or `numbers::decimal` when appropriate. To construct a number, parse its JSON text. Duplicate keys and unpaired Unicode surrogates are errors. Parsing and writing accept up to 64 nested containers. `json::stringify(&value)` returns `Result<Text, Text>` with compact output and sorted keys. Whitespace and escape spelling may change.

### CSV

```gran
let rows = csv::parse("item,price\n\"tea, green\",3").unwrap();
assert_eq!(rows[1][0], "tea, green");
let encoded = csv::stringify(&rows).unwrap();
assert_eq!(csv::parse(&encoded).unwrap(), rows);
```

`csv::parse(&str)` returns `Result<csv::Rows, ParseError>`. Rows are lists of text fields. Headers are ordinary rows and rows may have different widths. Commas separate fields. Double a quote inside a quoted field. Quoted fields preserve embedded line endings. Outside quotes, CRLF, LF and CR end records. Empty input gives zero rows. A blank record gives one empty field. Spaces are significant, including after a delimiter. A closing quote must be followed by a comma, line ending or end of input.

`csv::stringify(&rows)` returns `Result<Text, Text>` with CRLF separators. It quotes empty fields and fields containing commas, quotes or line breaks. A row with zero fields returns an error because it has no distinct encoding. See [csv_data.gran](examples/csv_data.gran).

### Handling errors

Both parsers read the whole input. Use `?` inside `fn main() -> AppResult` to propagate errors. To report a problem directly, match the result and print the error. `ParseError` exposes `format`, `line`, `column` and `message`. Physical lines and Unicode scalar columns start at 1. CRLF counts as one line break.

```gran
if let Err(err) = json::parse("{\n  \"id\" 7}") {
    assert_eq!((err.line, err.column), (2, 8));
    print(err);
}
```

Run `gran test tests/formats.gran --release` for round trips and malformed input checks.

## Web applications

`gran new service --web` creates a complete [word counter](examples/site/main.gran). Run `gran serve service` for loopback development. Configure a native server with `GRAN_ADDR`. Exact paths take precedence over named patterns such as `/tasks/:id`. Read a decoded segment with `req.params["id"]`. Query fields stay in `req.query`. Register `get(path, handler)` for a handler taking no arguments. Use `post(path, handler)` or `route(method, path, handler)` for a function taking `&web::Request`. Supported methods are GET, POST, PUT, PATCH and DELETE.

Read `request.method`, `request.path`, `request.query`, `request.content_type` and `request.body`. `request.form()` returns decoded URL-encoded fields or an error response. Use `router.handle(method, url, content_type, body)` in tests or `router.dispatch(method, url)` for a request without a body.

Native projects can enable `async = true` in `[package.metadata.gran]` and add Tokio to use `tasks::run` and `Router.route_async`. Enabling `sqlite = true` also enables async support and requires rusqlite. See [REST API setup and examples](docs/services.md) for dependencies, limits and rollback behavior.

`web::html`, `web::plain` and `web::json` take a status and text. `web::css` takes a stylesheet. Use `web::escape` on user-provided text inserted into HTML text nodes or quoted attributes. `json` expects serialized JSON. Use a serializer for dynamic data. Reserve stdout for responses in the WASI web adapter.

## Desktop applications

`gran new cleaner --desktop` generates a [list cleaner](examples/desktop/main.gran). `gran run cleaner` opens its Tk window. Build a layout with `desktop::Window::new(title)` followed by `input(id, caption, initial)`, `checkbox(id, caption, checked)`, `button(id, caption)` and `label(id, text)`. IDs must be unique. Use `window.run(handler)` with a function or closure accepting `(&str, &mut Window)`. Each button passes its ID and the current window. Read `ui.get(id)` and write `ui.set(id, value)`. Checkboxes use `"true"` and `"false"`. Keep callbacks short and reserve stdout for widget updates under WASI. `console::error` writes to stderr.

Use `editor(id, caption, initial)` for multiline text. In a running callback, `ui.open_text(title)` returns `AppResult<Option<Text>>`. Both `ui.save_text(title, text)` and `ui.confirm(message)` return `AppResult<bool>`. [Notebook](examples/notebook/main.gran) demonstrates cancellation and error handling.

Native desktop builds embed the window host script and launch Tcl/Tk through `wish`. Set `GRAN_WISH` to its executable if needed. Use `gran package PATH -o DIRECTORY` to create a release folder. The WASI variant includes a Node launcher. See the [desktop guide](docs/desktop.md).

## Migrating the original syntax

The original `screenit expr;`, `print expr;`, `var`, `func`, parenthesized conditions and `for (init; condition; step)` remain supported. Untyped `func` parameters and inferred value returns default to `Int`. New functions should use `fn` with explicit parameter and result types. The historical lexer fixture under `legacy/tests` used a separate draft syntax, including `then` and `give`, which is outside this grammar.
