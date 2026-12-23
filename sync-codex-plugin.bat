@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to synchronize Matt Panel.
  exit /b 1
)
if not defined HOME (
  echo HOME is not set. Set HOME and USERPROFILE, then retry.
  exit /b 1
)
if not defined USERPROFILE (
  echo USERPROFILE is not set. Set HOME and USERPROFILE, then retry.
  exit /b 1
)
node "%~dp0scripts\sync-codex-plugin.mjs"
exit /b %errorlevel%
