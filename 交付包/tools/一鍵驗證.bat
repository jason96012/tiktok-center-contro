@echo off
chcp 65001 >nul
title 直播助手 一鍵驗證
setlocal

rem  live 串流助手 — Windows 一鍵驗證工具（雙擊即可，不需要指令、不需要系統管理員權限）
rem  這個 .bat 只負責叫起 PowerShell 腳本，所有檢查與判定都在 verify-windows.ps1 裡。

set "PS1=%~dp0verify-windows.ps1"
if not exist "%PS1%" (
  echo 找不到 verify-windows.ps1，請把「一鍵驗證.bat」和「verify-windows.ps1」放在同一個資料夾。
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
if errorlevel 1 (
  echo.
  echo 如果視窗一閃就消失，請改在程式資料夾內對「一鍵驗證.bat」按右鍵 - 以系統管理員身分執行。
  pause
)
endlocal
