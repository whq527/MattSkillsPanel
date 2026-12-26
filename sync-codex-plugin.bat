@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   Matt Panel (Codex plugin) - one-click build and sync
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to synchronize Matt Panel.
  set "SYNC_RESULT=1"
  goto :finish
)
if not defined USERPROFILE (
  echo USERPROFILE is not set. Set USERPROFILE, then retry.
  set "SYNC_RESULT=1"
  goto :finish
)

set "NEED_INSTALL=0"
if not exist "%~dp0node_modules\esbuild\package.json" set "NEED_INSTALL=1"
if not exist "%~dp0node_modules\@modelcontextprotocol\ext-apps\package.json" set "NEED_INSTALL=1"
if not exist "%~dp0node_modules\smol-toml\package.json" set "NEED_INSTALL=1"

if "%NEED_INSTALL%"=="1" (
  echo Installing missing build dependencies with npm ci...
  where npm >nul 2>nul
  if errorlevel 1 (
    echo npm is required for first-time dependency setup.
    set "SYNC_RESULT=1"
    goto :finish
  )
  call npm ci
  if errorlevel 1 (
    echo Dependency installation failed.
    set "SYNC_RESULT=1"
    goto :finish
  )
)

echo Building and syncing Matt Panel to the local Codex plugin directory...
node "%~dp0scripts\sync-codex-plugin.mjs"
set "SYNC_RESULT=%errorlevel%"

:finish
if not "%SYNC_RESULT%"=="0" (
  echo.
  echo ************************************************************
  echo  [FAILED] Matt Panel sync to Codex failed. Exit code: %SYNC_RESULT%.
  echo           Check the error messages above.
  echo ************************************************************
) else (
  echo.
  echo ************************************************************
  echo  [OK] Matt Panel sync to Codex completed successfully.
  echo       Fully quit and reopen Codex to load the update.
  echo ************************************************************
)
if /i not "%MATT_SYNC_NO_PAUSE%"=="1" (
  echo.
  pause
)
endlocal & exit /b %SYNC_RESULT%
