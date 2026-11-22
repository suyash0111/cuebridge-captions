@echo off
setlocal
cd /d "%~dp0"
if not exist "runtime\Scripts\python.exe" (
    python -m venv runtime
    if errorlevel 1 goto failed
)
"runtime\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed
"runtime\Scripts\python.exe" setup_models.py
if errorlevel 1 goto failed
"runtime\Scripts\python.exe" register_engine.py
if errorlevel 1 goto failed
echo Setup complete. Open the website or load the Player Extension folder.
pause
exit /b 0
:failed
echo Setup stopped with an error. See the output above.
pause
exit /b 1
