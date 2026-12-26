# Moving to the GRAN 1.0 candidate

The [edition 1 contract](specification/gran-1.md) covers the self-hosted x64 compiler. The current development identifier is `1.0.0-testing.0`. See the [testing downloads](install.md) for the new packages and the historical beta.1 options. Keep a verified working installer and a backup of your project, data, package cache and lock file before testing any change.

## Identify your starting point

Run `gran --version` and locate the command with `Get-Command gran -All` in PowerShell or `command -v gran` in a POSIX shell. Test the new compiler by absolute path before changing PATH. Clear an old `GRAN_HOME` override in the test session. Keep the candidate separate from any npm-installed CLI.

| Starting point | Migration action |
| --- | --- |
| Hosted beta.1 project | Rebuild from source with the new compiler. Retain `gran.json` and review lock changes separately. A freestanding binary carries its runtime. |
| Rust preview or older Core examples | Check each module against [edition 1](specification/gran-1.md). Rewrite unsupported ownership, generic or import syntax. Use `Result<T,String>` for recoverable failures. |
| C or JavaScript host-specific integration | Move file, SQL and HTTP calls to [documented modules](portable-library.md). Retest error handling and permissions. |
| SQLite data | Use the full profile with system SQLite. Back up the database and export rows before converting to [GRAN SQL](gran-sql.md). The formats are distinct. |
| Offline software | Use numeric HTTP addresses or a local listener. Fetch dependencies with the full compiler and transfer the verified cache for standalone builds. |
| HTTPS services | Check the supported [TLS suites and certificate policy](native-services.md#compatibility-and-diagnostics). Choose a local CRL file or explicitly authorize online origins. |

## Rebuild and verify

Work in a copy. From its parent directory, run the following with a trusted candidate on PATH. Substitute your project for `app` and use `app-new.exe` on Windows.

~~~sh
gran check app
gran test app
gran build app -o app-new
~~~

If a dependency is missing, fetch from a trusted origin or use `gran fetch app --from DIRECTORY`. Run `gran lock app` only for a reviewed dependency change. Compare stdout, errors, exit status and persisted data with the previous application. Run the binary outside the project without the compiler on PATH. Test a restart and recovery from missing input. Rebuild for every target OS.

## Upgrade and rollback

Verify the publisher key and archive digest independently before installation. Use the [installer guide](install.md) with the same prefix. Open a new shell and verify which compiler resolves. The local installers retain a previous directory during replacement. To restore, reinstall the previous authenticated archive into the same prefix, verify its digest and rerun the project tests. Restore the matching data backup if a schema migration occurred. Uninstall through the matching installer. Check that the previous PATH entries remain intact.

The [upgrade test](../tests/install.mjs) accepts a second kit directory and verifies replacement, rejection of a corrupt replacement, byte-identical restoration and removal in an isolated prefix. This covers distinct profiles of one development version. A production upgrade from a signed public 1.x release has yet to be exercised.
