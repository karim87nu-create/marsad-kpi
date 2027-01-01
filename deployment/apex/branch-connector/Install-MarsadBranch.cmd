@echo off
cd /d "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy AllSigned -File "%~dp0Marsad-BranchConnector.ps1" -Mode Install
set "result=%ERRORLEVEL%"
if not "%result%"=="0" echo Activation was not confirmed. Contact the central administrator.
pause
exit /b %result%
