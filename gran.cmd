@echo off
setlocal
if exist "%USERPROFILE%\.cargo\bin\gran.exe" (
    "%USERPROFILE%\.cargo\bin\gran.exe" %*
) else if exist "%USERPROFILE%\.cargo\bin\gran.cmd" (
    call "%USERPROFILE%\.cargo\bin\gran.cmd" %*
) else (
    cargo run --quiet --locked --release --manifest-path "%~dp0Cargo.toml" -- %*
)
exit /b %errorlevel%
