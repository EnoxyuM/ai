@echo off
cd /d "%~dp0"
set CSC=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" set CSC=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo [ERROR] .NET Framework csc.exe not found.
  pause
  exit /b 1
)
echo Building WibecoderBridge.exe ...
"%CSC%" /nologo /target:winexe /out:WibecoderBridge.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll WibecoderBridgeTray.cs
if %errorlevel% neq 0 (
  echo Build failed.
  pause
  exit /b 1
)
echo Done! Starting WibecoderBridge.exe in system tray...
start "" "%~dp0WibecoderBridge.exe"
