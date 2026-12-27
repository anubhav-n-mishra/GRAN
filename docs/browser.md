# Building a browser application

To combine the browser with a GRAN HTTP server, see [full-stack projects](fullstack.md) for shared validation, `ui::int`, `ui::fetch`, `ui::post` and `ui::decode`.

Use a compiler built from this checkout. The experimental JavaScript backend accepts [Core 3](specification/core3.md) programs. It checks the typed tree and verifies the intermediate instructions before emitting JavaScript from the structured tree. Built apps need a modern browser with BigInt support. They run without a GRAN installation or a package manager.

## Run Daymark

```sh
gran check --web examples/core_daymark.gran
gran build --web examples/core_daymark.gran -o daymark.html
```

Open `daymark.html`. Check a task, choose **Completed**, then add a task. Daymark returns to **All**. Use Back and Forward to revisit filters. Reload to check persistence. **Remove** deletes a task from the list.

[Daymark](../examples/core_daymark.gran) defines its components and update logic in GRAN. The HTML build embeds the browser runtime and an optional [stylesheet](../examples/core_daymark.css) beside the input with the same base name. Use trusted CSS. Closing style tags are rejected. Both build commands require a fresh output path to prevent overwrites.

## Write a component

Save this as `counter.gran` and run `gran build --web counter.gran -o counter.html`.

```gran
fn counter(n: Int) {
    ui::group("counter");
    ui::heading(ui::join("Count ", ui::str(n)));
    ui::button("Add one", "increment");
    ui::end();
}

fn main() {
    counter(ui::number("count", 0));
}

fn update(action: String, value: String) {
    if action == "increment" {
        ui::put("count", ui::number("count", 0) + 1);
    }
}
```

A component is an ordinary function called during rendering. The runtime calls `main` on mount, after each update and when the URL fragment changes. Each render replaces the contents of one main element. Keep state writes and navigation inside `update`. Build elements inside the view. Unbalanced groups fail at runtime. Interactive controls require the exact two-string callback above, with no return value.

## Browser bindings

Labels, paths, keys, actions and event values are strings. Text goes into DOM text nodes. Markup in a label stays literal.

| Call | Effect |
| --- | --- |
| `ui::title(title)` | Set the document title. |
| `ui::group(className)`, `ui::end()` | Open and close a div for layout. |
| `ui::heading(label)`, `ui::text(label)` | Append a heading or inline span. |
| `ui::button(label, action)` | Send the action with an empty value on click. |
| `ui::check(label, action, checked)` | Render a labeled checkbox from a Bool. Changes send "true" or "false". |
| `ui::form(prompt, submitLabel, action)` | Submit trimmed, nonempty text from a single required field with a 160-character limit. Use distinct actions so drafts survive rerenders. |
| `ui::get(key, fallback)`, `ui::set(key, value)` | Read or write a String. |
| `ui::number(key, fallback)`, `ui::put(key, value)` | Read or write an Int. Missing or invalid values use the supplied fallback. |
| `ui::str(n)`, `ui::join(a, b)`, `ui::trim(value)` | Format an Int, concatenate strings or trim whitespace. |
| `ui::link(label, path)` | Create a hash link. The matching link receives aria-current="page". |
| `ui::path()`, `ui::navigate(path)` | Read the fragment without # (default /) or change it from an event handler. |

Use paths like `/active` or `/projects/42`. Generated routes start with a slash and accept ASCII letters, digits, underscores, slashes and hyphens. Compare the returned string in GRAN and handle unknown paths. Hash routes need no server rewrites.

State is a map of strings scoped to the origin and URL pathname. Fragments share the same state. Use distinct keys and keep secrets out of browser storage. The view renders after storage initialization. Tests should wait for a visible element before counting rows.

### Saving across tabs

Rebuild and reload **all** copies before switching versions. For HTTP and HTTPS pages, the first visit imports the old `gran.ui.v1:` localStorage array into the `pages` store of IndexedDB database `gran.ui.v2`. Import leaves the old snapshot untouched. Older and newer pages do not sync. Export important data before upgrading or reverting.

Each action reads the latest committed state and writes the result in one read-write transaction. Form submissions reapply the submitted text. A stale button or checkbox refreshes the view and prompts the user to retry. The runtime preserves unsent drafts. Rendering and queued network requests follow the commit. BroadcastChannel provides optional change notices. Correctness does not require Web Locks.

If storage is blocked, malformed or full, a warning indicates that updates are local to this tab. Copy unsaved work before leaving. Direct `file:` pages use localStorage for single-tab use. Serve the application over HTTP for concurrent edits. There is no server backup.

## Generate and inspect JavaScript

```sh
gran inspect js examples/core_results.gran
gran build --js examples/core_results.gran -o results.js
node results.js
```

Console programs print to the JavaScript console. Browser bindings require a DOM, so load a UI script after the body exists or use the HTML build. The native and reference targets reject browser calls. Preview libraries such as SQLite and Tokio cannot be imported into Core browser programs.

The generator emits one function per checked function, checked BigInt arithmetic, single-precision rounding and runtime checks for bounds, call depth and execution budgets. Inline version 3 source maps include GRAN source text and imported modules. Review the embedded sources before sharing a build.

## Verify changes

Run `cargo test --release --locked --test javascript` with Node.js 24 to compare output with the reference machine and check traps, diagnostics, maps and HTML packaging. To run the [browser suite](../tests/browser.cjs) on Linux with the HTML built above, use

```sh
npm install --prefix target/browser-test --ignore-scripts playwright-core@1.66.1
NODE_PATH="$PWD/target/browser-test/node_modules" CHROME="$(command -v google-chrome)" node tests/browser.cjs daymark.html
```

Set `CHROME` to the browser executable path for Chrome or Edge. The suite uses a temporary browser profile.
