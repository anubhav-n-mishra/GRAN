# Desktop apps in GRAN

[Notebook](../examples/notebook/main.gran) edits plain text. It supports multiline input, undo, Open, Save As and confirmation before discarding edits. The older [list cleaner](../examples/desktop/main.gran) illustrates checkboxes and single-line fields.

## Run Notebook

Build the compiler from the checkout with `cargo install --path . --locked`. Install Tcl/Tk 8.6 with the `wish` executable on PATH. A graphical session is required. If the executable has a different name, set `GRAN_WISH` to its full path. For example, Windows users with Git's Tk installed can use the following PowerShell commands.

```powershell
$env:GRAN_WISH = "C:\Program Files\Git\mingw64\bin\wish.exe"
gran run examples/notebook --native --locked
```

Enter several lines and choose **Save as…**. Close the app, launch it again and choose **Open…** to read the file. The app stores only explicitly saved files. Use **Clear** to empty the editor. Cancelling an operation or encountering an error leaves the current text in place.

To create your own desktop project, run `gran new cleaner --desktop` and edit the generated main.gran. A desktop manifest has `desktop = true` under `[package.metadata.gran]`.

## Package for another machine

```sh
gran package examples/notebook --native --locked -o Notebook-native
gran package examples/notebook --wasm --locked -o Notebook-wasi
```

Each command builds an optimized release into a new directory. Create the parent directory first. Existing destinations are refused. Copy the entire folder to the receiving machine. See RUN.txt inside the folder for launch instructions.

| Package | How to start | Requirements |
| --- | --- | --- |
| Native | Run notebook or notebook.exe | Matching OS and CPU, system libraries and Tk |
| WASI | Run `node desktop.mjs` or double-click Launch.cmd on Windows | Node.js 24 and Tk |

WASI compilation also needs `rustup target add wasm32-wasip1` on the build machine. The Windows launcher uses GRAN_WISH when set, then Git for Windows' bundled wish when installed in the default Program Files location, then PATH. Node may print a WASI experimental warning.

These are portable folders. They do not include an installer, signing, the GRAN compiler, Tcl/Tk, Node or arbitrary user assets. Bundle any additional files your application reads. Only run trusted applications. The Tk host performs file access for the selected paths on both targets.

## Window API

Build a window by chaining methods on `desktop::Window::new(title)`. Each control has a unique ID. The layout is a fixed vertical stack. The editor grows with the window. The callback receives the clicked button ID and a mutable window. Read current values using `ui.get(id)` and change them with `ui.set(id, value)`.

| Method | Meaning |
| --- | --- |
| `editor(id, caption, initial)` | Multiline text with undo and a close prompt for unsaved edits |
| `input(id, caption, initial)` | Single-line text |
| `checkbox(id, caption, checked)` | Read back as "true" or "false" |
| `label(id, text)` | Display output or errors |
| `button(id, caption)` | Invoke the handler |
| `open_text(title)` | Return `AppResult<Option<Text>>` with None on cancellation |
| `save_text(title, text)` | Return `AppResult<bool>` with false on cancellation |
| `confirm(message)` | Return `AppResult<bool>` with true only on Yes |

Dialogs run synchronously inside the callback. Clone a borrowed widget value before calling a mutable dialog method. This example saves the contents of a control named body.

```gran
fn save(ui: &mut desktop::Window) -> AppResult {
    let draft = ui.get("body").to_owned();
    if ui.save_text("Save note", &draft)? {
        ui.set("status", "Saved");
    }
    Ok(())
}
```

Text files must contain valid UTF-8 without NUL characters and fit within 1 MiB. The host writes a temporary file beside the destination, closes it and renames it into place. Saving replaces the file and can change its permissions. Opening or saving returns errors to the handler. Keep callbacks short and use stderr for logs because the WASI host exchanges widget frames and dialog replies over standard input and output.

## Verify

Run `cargo test --release --locked --test native desktop_packages` for package creation and overwrite protection. Repeat with `GRAN_TARGET=wasm`. Run the app's named test with `gran test examples/notebook --locked`.

On Linux with Tk 8.6 and Xvfb, run the following from the repository root after packaging.

```sh
chmod +x tests/notebook-smoke.tcl
export GRAN_TEST_DIR="$(mktemp -d)"
export GRAN_WISH="$PWD/tests/notebook-smoke.tcl"
xvfb-run -a wish tests/dialogs.tcl granlang/desktop.tcl
xvfb-run -a ./Notebook-native/notebook
xvfb-run -a node Notebook-wasi/desktop.mjs
unset GRAN_WISH GRAN_TEST_DIR
```

The dialog test cancels the real Tk X11 pickers and confirmation prompt. The package test drives the editor and buttons with scripted dialog choices, checks exact UTF-8 bytes, and verifies recovery after invalid input or a failed save.
