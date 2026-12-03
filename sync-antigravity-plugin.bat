@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   Matt Panel (Antigravity 插件) 一键构建与同步
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 18+ 后重试。
  set "EXIT_CODE=1"
  goto :finish
)

set "NEED_INSTALL=0"
if not exist "%~dp0node_modules\esbuild" set "NEED_INSTALL=1"
if not exist "%~dp0node_modules\@modelcontextprotocol\ext-apps" set "NEED_INSTALL=1"

if "%NEED_INSTALL%"=="1" (
  echo [提示] 缺少构建依赖，正在自动执行 npm install ...
  where npm >nul 2>nul
  if errorlevel 1 (
    echo [错误] 未检测到 npm，请先安装 Node.js / npm 后重试。
    set "EXIT_CODE=1"
    goto :finish
  )
  call npm install
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络或 npm 配置后重试。
    set "EXIT_CODE=1"
    goto :finish
  )
  echo.
)

echo 正在打包并同步到本机 Antigravity 插件目录...
node "%~dp0scripts\sync-antigravity-plugin.mjs" %*
set "EXIT_CODE=%errorlevel%"

echo.
if "%EXIT_CODE%"=="0" (
  echo [完成] 已成功构建并同步 Matt Panel 插件。
) else (
  echo [失败] 构建或同步过程中出现错误（退出码：%EXIT_CODE%），请查看上方输出。
)

:finish
if /i not "%MATT_SYNC_NO_PAUSE%"=="1" (
  echo.
  pause
)
endlocal & exit /b %EXIT_CODE%
