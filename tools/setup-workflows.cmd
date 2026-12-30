@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js 20 或更高版本，再重新打开工具。
) else (
  node ".\workflows.mjs"
)
popd
pause
