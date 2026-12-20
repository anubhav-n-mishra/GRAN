@echo off
setlocal
set "GRAN_HOME=%~dp0"
node "%~dp0selfhost\cli.cjs" %*
exit /b %errorlevel%
