@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-SpaceTorpedo.ps1"
if errorlevel 1 (
  pause
  exit /b 1
)
