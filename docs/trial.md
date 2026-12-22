# Fresh developer trial

Start with a clean environment and the candidate revision. Use the [installation guide](../README.md) and the [VS Code instructions](../editors/vscode/README.md). Ask for help only when stuck and record what was missing. Use a disposable trusted project without secrets.

1. Record the revision, OS, CPU, Rust, Node, editor and GRAN versions. Install the compiler and extension using the instructions. Verify which compiler the editor actually uses.
2. Create a console project. Run it, add a named test and change its greeting. Introduce a syntax error without saving. Check the diagnostic position and try completion, formatting and linting.
3. Fix the file, test it and build it. Repeat with WASI where available. Compare the observable output. Open the Core factorial example, set a breakpoint and inspect a local value.
4. Build the example closest to your work. Record any required software or permissions missing from the instructions. Restore the previous toolchain and verify the old project still builds.

## Independent native kit trial

On a Windows or Linux x86-64 machine, obtain the matching archive and its authenticated digest from the maintainer. Record the archive digest and CPU architecture. Extract it into a fresh folder with a space in its name. Keep the old version intact.

1. Follow [the native guide](independent.md) without installing Rust, Cargo, Node, GCC or binutils. Run the workers and articles examples. Rebuild the compiler and compare its bytes with the supplied binary.
2. From a different working directory, use the absolute compiler path to build a small program of your own. Copy just the resulting executable to another directory and run it. Verify its output.
3. Introduce a type error and confirm the previous good executable survives a failed build. Correct the program and build to a fresh filename.
4. Build Pressroom and exercise both a valid and an invalid order in a browser. Stop the server, switch back to the old compiler and rerun a known good program. Record any additional permissions or tools needed at each step.

Report the native results separately from the preview and editor results. Include both compiler hashes and the output of `--version`. Treat a missing authenticated archive, unexpected dependency or differing compiler bytes as a blocker.

## Report template

- Candidate commit and installation source
- Platform and tool versions
- Outcome for each step and elapsed time to first successful run
- Commands, expected behavior, actual behavior and minimal reproduction for each failure
- Assistance needed and documentation changes suggested
- Blocker tracking link, fix revision and retest outcome

Remove local usernames, private paths, credentials and customer information. Submit a redacted report by agreement with the maintainer. Use [private reporting](../SECURITY.md) for security concerns. Only count a report after the participant has performed the tasks.
