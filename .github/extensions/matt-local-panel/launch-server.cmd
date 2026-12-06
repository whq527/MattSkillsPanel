@echo off
rem 双击本文件即可在浏览器里打开 Matt Local Markdown 面板（只读）。
rem 若当前位置无法自动识别工作区，面板仍会启动，可在页面中手动选择工作区目录。
rem 要直接打开指定仓库时，把根目录作为参数传给本文件即可。
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install Node.js 18+ and retry.
  pause
  exit /b 1
)

chcp 65001 >nul
node "%~dp0launch-server.mjs" %*
if errorlevel 1 (
  echo.
  echo Panel exited with an error; see the message above.
  pause
)
endlocal