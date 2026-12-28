@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to synchronize Matt Panel.
  set "rc=1"
  goto done
)
if not defined USERPROFILE (
  echo USERPROFILE is not set. Set USERPROFILE, then retry.
  set "rc=1"
  goto done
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
    set "rc=1"
    goto done
  )
  call npm ci
  if errorlevel 1 (
    echo Dependency installation failed.
    set "rc=1"
    goto done
  )
)
node "%~dp0scripts\sync-codex-plugin.mjs"
set "rc=%errorlevel%"
:done
popd
if not "%rc%"=="0" (
  echo.
  echo ************************************************************
  echo  [FAILED] Matt Panel sync to Codex failed.
  echo           Check the error messages above.
  echo ************************************************************
) else (
  echo.
  echo ************************************************************
  echo  [OK] Matt Panel sync to Codex completed successfully.
  echo       Fully quit and reopen Codex to load the update.
  echo ************************************************************
)
set "QUIET=0"
if /i "%MATT_SYNC_NO_PAUSE%"=="1" set "QUIET=1"
:check_quiet
if "%~1"=="" goto quiet_done
if /i "%~1"=="--quiet" set "QUIET=1"
shift
goto check_quiet
:quiet_done
if not "%QUIET%"=="1" pause
exit /b %rc%
