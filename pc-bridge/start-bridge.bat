@echo off
title Wibecoder PC Bridge (Windows 10)
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Install Node.js LTS from https://nodejs.org/ and run this script again.
  pause
  exit /b 1
)
echo Starting Wibecoder PC Bridge on http://127.0.0.1:47821 ...
node bridge-server.js
pause
