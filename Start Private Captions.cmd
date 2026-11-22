@echo off
setlocal
cd /d "%~dp0"
if not exist "runtime\Scripts\pythonw.exe" goto missing
start "" "runtime\Scripts\pythonw.exe" -B "app.py"
exit /b 0
:missing
echo Run Setup.cmd first.
pause
exit /b 1
