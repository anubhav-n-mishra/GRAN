# Fresh developer trial

Start with a clean environment and the candidate revision. Use the [installation guide](../README.md) and the [VS Code instructions](../editors/vscode/README.md). Ask for help only when stuck and record what was missing. Use a disposable trusted project without secrets.

1. Record the revision, OS, CPU, Rust, Node, editor and GRAN versions. Install the compiler and extension using the instructions. Verify which compiler the editor actually uses.
2. Create a console project. Run it, add a named test and change its greeting. Introduce a syntax error without saving. Check the diagnostic position and try completion, formatting and linting.
3. Fix the file, test it and build it. Repeat with WASI where available. Compare the observable output. Open the Core factorial example, set a breakpoint and inspect a local value.
4. Build the example closest to your work. Record any required software or permissions missing from the instructions. Restore the previous toolchain and verify the old project still builds.

## Report template

- Candidate commit and installation source
- Platform and tool versions
- Outcome for each step and elapsed time to first successful run
- Commands, expected behavior, actual behavior and minimal reproduction for each failure
- Assistance needed and documentation changes suggested
- Blocker tracking link, fix revision and retest outcome

Remove local usernames, private paths, credentials and customer information. Submit a redacted report by agreement with the maintainer. Use [private reporting](../SECURITY.md) for security concerns. Only count a report after the participant has performed the tasks.
