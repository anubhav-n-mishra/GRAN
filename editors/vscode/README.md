# GRAN Language for Visual Studio Code

Open a `.gran` file to activate GRAN highlighting. The grammar covers classes, contracts, tests, types, raw strings, interpolation, nested comments and legacy syntax. The extension also configures bracket pairs, comment shortcuts and indentation. Try **Insert Snippet** with `fn`, `class`, `test`, `print` or `for`.

## Install

Download the **gran-vscode** artifact from a successful [GRAN workflow](https://github.com/anubhav-n-mishra/GRAN/actions/workflows/ci.yml), extract the ZIP, then choose **Extensions → … → Install from VSIX** and select `gran-language.vsix`. Alternatively, run the command below in the extracted folder.

```sh
code --install-extension gran-language.vsix
```

If an existing editor still shows Plain Text, run **Developer: Reload Window**. Select **GRAN** in the language picker at the bottom right. Remove any conflicting `*.gran` mapping in `files.associations`. Colors depend on the active theme.

This is a declarative TextMate extension. It runs without a compiler. For type errors and ownership diagnostics, install [GRAN](https://github.com/anubhav-n-mishra/GRAN) and run `gran check path/to/program.gran` in the terminal.

## Build from source

From `editors/vscode`, use Node 24 and npm.

```sh
npm ci --ignore-scripts
npm test
npx --yes @vscode/vsce@3.9.2 package --no-dependencies --out gran-language.vsix
```

The tests load the grammar through Microsoft's TextMate tokenizer and Oniguruma engine. Test dependencies stay outside the VSIX.
