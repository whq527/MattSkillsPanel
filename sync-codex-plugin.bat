@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to synchronize Matt Panel.
  exit /b 1
)
if not defined USERPROFILE (
  echo USERPROFILE is not set. Set USERPROFILE, then retry.
  exit /b 1
)
set "NEED_INSTALL=0"
if not exist "%~dp0node_modules\esbuild\package.json" set "NEED_INSTALL=1"
if not exist "%~dp0node_modules\@modelcontextprotocol\ext-apps\package.json" set "NEED_INSTALL=1"
if not exist "%~dp0node_modules\smol-toml\package.json" set "NEED_INSTALL=1"
if "%NEED_INSTALL%"=="1" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo npm is required for first-time dependency setup.
    exit /b 1
  )
  pushd "%~dp0"
  call npm ci
  if errorlevel 1 (
    popd
    echo Dependency installation failed.
    exit /b 1
  )
  popd
)
node "%~dp0scripts\sync-codex-plugin.mjs"
set "SYNC_RESULT=%errorlevel%"
if not defined MATT_SYNC_NO_PAUSE pause
exit /b %SYNC_RESULT%
