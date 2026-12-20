@echo off
setlocal
set "GRAN_HOME=%~dp0"
node "%~dp0selfhost\seed.cjs" %*
exit /b %errorlevel%
