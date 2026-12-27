# GRAN Language for Visual Studio Code

[Explore GRAN](https://gran.amvelt.com) | [GRAN home](https://gran.kuroex.in) | [Language documentation](https://doc-gran.kuroex.in)

Open a `.gran` file to activate GRAN highlighting. The grammar covers classes, contracts, tests, types, raw strings, interpolation, nested comments and legacy syntax. The extension also configures bracket pairs, comment shortcuts and indentation. Try **Insert Snippet** with `fn`, `class`, `test`, `print` or `for`.

## GRAN file icon

Starting with 0.2.1, `.gran` files use the orange GRAN logo in Explorer and editor tabs with compatible light and dark file icon themes. If a generic icon appears, run **Preferences: File Icon Theme**, select **Seti (Visual Studio Code)**, then run **Developer: Reload Window**. Check that the language picker shows **GRAN**. [File icon themes](https://code.visualstudio.com/api/extension-guides/file-icon-theme#language-default-icons) can override the language icon.

## Using the self-hosted compiler

Install [GRAN](https://github.com/anubhav-n-mishra/GRAN/blob/master/docs/install.md) and run `gran --version` in a new terminal. Install the extension with `code --install-extension anubhav-n-mishra.gran-language`. Restart VS Code after changing PATH. Open a trusted folder and save this as `hello.gran`.

```gran
fn main() {
    print("hello world");
}
```

Run **GRAN: Check Saved Program** and then `gran run hello.gran` in the terminal. Replace the quoted string with `missing` to see an error in Problems. Undo the edit to clear it.

Version 0.2.2 detects the self-hosted CLI automatically. Leave `gran.profile` on `auto`, `gran.compilerPath` on `gran` and `gran.compilerArgs` empty. No Node.js launcher is needed. If GRAN is missing from PATH, set `gran.compilerPath` to the absolute path of your installed executable in User Settings. Compiler failures appear under **Output → GRAN**. A warning on `fn` mentioning `--json` comes from an older extension. Update and reload the window.

## Offline install

Download the **gran-vscode** artifact from a successful [GRAN workflow](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml), extract the ZIP, then choose **Extensions → … → Install from VSIX** and select `gran-language.vsix`. Alternatively, run the command below in the extracted folder.

```sh
code --install-extension gran-language.vsix
```

If an existing editor still shows Plain Text, run **Developer: Reload Window**. Select **GRAN** in the language picker at the bottom right. Remove any conflicting `*.gran` mapping in `files.associations`. Colors depend on the active theme.

## Configure the compiler

Compiler commands run only in trusted workspaces. Highlighting, local suggestions, formatting, bracket diagnostics and linting work offline. Use an executable with separate arguments for launchers. The following optional WSL example assumes GRAN is installed in Ubuntu.

```json
{
  "gran.compilerPath": "C:/Windows/System32/wsl.exe",
  "gran.compilerArgs": ["-d", "Ubuntu", "--exec", "/home/me/.local/bin/gran"],
  "gran.profile": "auto",
  "gran.diagnostics": true,
  "gran.lint": true
}
```

## Edit and check

- Open a saved GRAN file. After 350 ms of inactivity the extension sends the current text on stdin. It cancels superseded checks and ignores stale replies. Other files are read from disk. Problems in dependencies are identified by file and line on the entry document.
- **GRAN: Check Saved Program** saves the active document and requests a check. In Preview this runs Cargo and can execute build scripts. Use it for type and ownership errors. Live Preview checks only run the GRAN front end.
- **Ctrl+Space** suggests keywords, types, document names, sibling module declarations, browser bindings and bundled native signatures. Try `dictionary`. Preview uses `gran api --json`. Suggestions are lexical and may include names from other scopes.
- **Format Document** applies the editor's indentation settings, trims trailing spaces and adjusts spacing around assignments, commas and type annotations. It preserves line endings and leaves structurally incomplete documents alone.
- The linter flags likely unused bindings, comparisons to boolean literals and duplicate semicolons. It uses syntax heuristics. Prefix deliberately unused names with an underscore or turn off `gran.lint`.

Native auto mode checks standalone files, detects `ui::` browser calls and pairs `shared.gran` with `client.gran`. Live full-stack checks combine the edited file with saved siblings. Server checks use an empty `clientPage` stub. Check Saved Program validates the whole app when `portable.gran` is present, or the project for `main.gran` beside `gran.json`. Live checks use single-file resolution and may report missing project dependencies or a missing entry point in a module. Use `web` or `portable` to override auto detection.

## Debug a Core program (legacy preview only)

The freestanding compiler has no Core debug adapter. Use `gran run FILE.gran` for native execution. The following instructions require the preview compiler.

Open examples/core.gran and click the gutter beside `print(factorial(n));`. Run **GRAN: Debug Core File** or choose **GRAN Core** in Run and Debug. Continue to the breakpoint, inspect n in Variables, and step into factorial. The Debug Console displays program output. Use the following launch configuration to skip the initial stop.

```json
{
  "version": "0.2.0",
  "configurations": [{
    "type": "gran",
    "request": "launch",
    "name": "Debug GRAN Core",
    "program": "${file}",
    "stopOnEntry": false
  }]
}
```

Debugging executes saved Core programs on the reference machine. It supports line breakpoints, continue, stepping in, over and out, call stacks and local-name watches. Requests for breakpoints on blank or non-executable lines do not relocate. Changes to breakpoints take effect on resume. Values are initialized frame slots, including prior inner scopes. Collections and records show summaries. Expression evaluation, native binaries, browser programs and Preview servers are outside this debugger's scope.

## Build from source

From `editors/vscode`, use Node 24 and npm.

```sh
npm ci --ignore-scripts
npm test
node native-test.cjs  # requires self-hosted gran on PATH
npx --yes @vscode/vsce@3.9.2 package --no-dependencies --out gran-language.vsix
```

The tests load the grammar through Microsoft's TextMate tokenizer and Oniguruma engine. They also test linting, symbol collection and formatter idempotence on the checkout's examples. Test dependencies stay outside the VSIX.

For an extension-host smoke test, use a disposable workspace containing a copy of examples/core.gran and a compiler on PATH. From editors/vscode on Linux, run

```sh
tmp=$(mktemp -d)
mkdir "$tmp/work"
cp ../../examples/core.gran "$tmp/work/"
code --user-data-dir="$tmp/user" --extensions-dir="$tmp/extensions" --disable-workspace-trust --extensionDevelopmentPath="$PWD" --extensionTestsPath="$PWD/host-test.cjs" "$tmp/work"
```

Set `GRAN_NATIVE_TEST=1` and use the hello example as core.gran for the native smoke test, which skips preview debugging. Only use the trust override with this isolated fixture. The test edits the copy, checks diagnostics, formatting and completion, then debugs the restored source. Look for PASS in work/report.log.
