@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "%~dp0dist-electron\electron\main.js" (
  echo [1/2] 首次运行或缺少构建产物，正在自动编译...
  call npm.cmd run build
  if errorlevel 1 (
    echo 编译失败，请检查上方错误信息。
    pause
    exit /b 1
  )
) else if not exist "%~dp0dist\index.html" (
  echo [1/2] 缺少前端构建产物，正在自动编译...
  call npm.cmd run build
  if errorlevel 1 (
    echo 编译失败，请检查上方错误信息。
    pause
    exit /b 1
  )
)

echo [2/2] 正在启动雀魂牌效与 AI 复盘助手...
start "" "%~dp0node_modules\electron\dist\electron.exe" --no-sandbox "%~dp0."
