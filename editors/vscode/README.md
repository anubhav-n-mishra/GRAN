# GRAN Language for Visual Studio Code

Open a `.gran` file to activate GRAN highlighting. The grammar covers classes, contracts, tests, types, raw strings, interpolation, nested comments and legacy syntax. The extension also configures bracket pairs, comment shortcuts and indentation. Try **Insert Snippet** with `fn`, `class`, `test`, `print` or `for`.

## GRAN file icon

Starting with 0.2.1, `.gran` files use the orange GRAN logo in Explorer and editor tabs with compatible light and dark file icon themes. If a generic icon appears, run **Preferences: File Icon Theme**, select **Seti (Visual Studio Code)**, then run **Developer: Reload Window**. Check that the language picker shows **GRAN**. [File icon themes](https://code.visualstudio.com/api/extension-guides/file-icon-theme#language-default-icons) can override the language icon.

## Using the self-hosted compiler

Set `gran.profile` to `portable`, `gran.compilerPath` to `node` and `gran.compilerArgs` to an array containing the absolute path to `selfhost/cli.cjs`. This checks the open buffer as a standalone portable program. For a browser entry select `web`. Use `gran debug FILE.gran` in a terminal for portable breakpoints. The extension's built-in debug adapter targets the preview compiler. For other editors, `gran lsp` speaks LSP over standard input and output.

## Install

Download the **gran-vscode** artifact from a successful [GRAN workflow](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml), extract the ZIP, then choose **Extensions → … → Install from VSIX** and select `gran-language.vsix`. Alternatively, run the command below in the extracted folder.

```sh
code --install-extension gran-language.vsix
```

If an existing editor still shows Plain Text, run **Developer: Reload Window**. Select **GRAN** in the language picker at the bottom right. Remove any conflicting `*.gran` mapping in `files.associations`. Colors depend on the active theme.

## Configure the compiler

The preview profile uses the Phase 8 compiler. Build it from the matching GRAN checkout with `cargo install --path . --locked`. Check that `gran --help` lists `check --stdin` and `debug --reference`. If VS Code cannot find the compiler, set **Gran › Compiler Path** to its absolute executable path in User Settings. Compiler commands run only in trusted workspaces. Highlighting, local suggestions, formatting, bracket diagnostics and linting work offline.

On Windows use gran.exe or configure a launcher directly. For example, replace the distribution and executable path in these User Settings with your own. Use a directory visible to WSL. The extension supplies the source directory as the working directory and passes file names as separate arguments. Shell commands and batch files are unsupported.

```json
{
  "gran.compilerPath": "C:/Windows/System32/wsl.exe",
  "gran.compilerArgs": ["-d", "Ubuntu", "--exec", "/home/me/.cargo/bin/gran"],
  "gran.profile": "auto",
  "gran.diagnostics": true,
  "gran.lint": true
}
```

## Edit and check

- Open a saved GRAN file. After 350 ms of inactivity the extension sends the current text on stdin. It cancels superseded checks and ignores stale replies. Other files are read from disk. Problems in dependencies are identified by file and line on the entry document.
- **GRAN: Check Saved Program** saves the active document and requests a check. In Preview this runs Cargo and can execute build scripts. Use it for type and ownership errors. Live Preview checks only run the GRAN front end.
- **Ctrl+Space** suggests keywords, types, document names, sibling module declarations, browser bindings and signatures from `gran api --json`. Try `lists::`. Suggestions are lexical and may include names from other scopes.
- **Format Document** applies the editor's indentation settings, trims trailing spaces and adjusts spacing around assignments, commas and type annotations. It preserves line endings and leaves structurally incomplete documents alone.
- The linter flags likely unused bindings, comparisons to boolean literals and duplicate semicolons. It uses syntax heuristics. Prefix deliberately unused names with an underscore or turn off `gran.lint`.

Choose `gran.profile` when automatic selection is unsuitable. Auto selects fullstack for paired client.gran and shared.gran, web for UI calls, reference for core.gran and core_*.gran entry examples, and preview otherwise. The standalone helper core_rates.gran uses preview. Reference checks include Core types, web adds browser checks and fullstack validates the combined client and shared declarations. Use preview for the full-stack server.

## Debug a Core program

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

Only use the trust override with this isolated fixture. The test edits the copy, checks diagnostics, formatting and completion, then debugs the restored source. Look for PASS in work/report.log.
