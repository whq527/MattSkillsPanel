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

if not exist "%~dp0node_modules\esbuild" (
  echo [错误] 缺少构建依赖（node_modules\esbuild）。
  echo 请先在仓库根目录执行 npm install 后重试。
  set "EXIT_CODE=1"
  goto :finish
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
