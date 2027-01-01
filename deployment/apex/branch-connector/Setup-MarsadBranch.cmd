@echo off
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo Right-click this file and choose: Run as administrator
  pause
  exit /b 1
)
certutil.exe -addstore Root "%~dp0Marsad-Publisher.cer" >nul
if errorlevel 1 goto failed
certutil.exe -addstore TrustedPublisher "%~dp0Marsad-Publisher.cer" >nul
if errorlevel 1 goto failed
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy AllSigned -File "%~dp0Setup-MarsadBranch.ps1" %*
if errorlevel 1 goto failed
pause
exit /b 0
:failed
echo Not finished. Take a photo of this window.
pause
exit /b 1
