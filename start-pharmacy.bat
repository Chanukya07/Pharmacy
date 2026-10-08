@echo off
setlocal
title Pharmacy Desk
cd /d "%~dp0"

echo Pharmacy Desk launcher
echo ======================

if not exist "app.py" goto :not_extracted
if not exist "scripts\launch.py" goto :not_extracted
if not exist "static\index.html" goto :not_extracted

set "PHARMACY_PYTHON="
where py >nul 2>&1
if not errorlevel 1 (
  py -3 -c "import sys; raise SystemExit(0 if sys.version_info ^>= (3, 10) else 1)" >nul 2>&1
  if not errorlevel 1 set "PHARMACY_PYTHON=py -3"
)

if not defined PHARMACY_PYTHON (
  where python >nul 2>&1
  if not errorlevel 1 (
    python -c "import sys; raise SystemExit(0 if sys.version_info ^>= (3, 10) else 1)" >nul 2>&1
    if not errorlevel 1 set "PHARMACY_PYTHON=python"
  )
)

if not defined PHARMACY_PYTHON goto :python_missing

echo Starting the local pharmacy server and browser...
%PHARMACY_PYTHON% scripts\launch.py
set "PHARMACY_EXIT=%ERRORLEVEL%"

echo.
if not "%PHARMACY_EXIT%"=="0" (
  echo Pharmacy Desk did not start successfully.
  echo Read the message above and check data\startup.log if it was created.
)
echo Press any key to close this window.
pause
endlocal & exit /b %PHARMACY_EXIT%

:not_extracted
echo ERROR: The application files are incomplete.
echo.
echo Extract the entire Pharmacy-Desk-Offline.zip to Documents first.
echo Then open the extracted Pharmacy-Desk folder and double-click start-pharmacy.bat.
echo Do not run this file from inside the ZIP preview.
echo.
pause
endlocal & exit /b 1

:python_missing
echo ERROR: Python 3.10 or newer was not found.
echo.
echo Install Python from https://www.python.org/downloads/windows/
echo During installation, select "Add python.exe to PATH", then run this file again.
echo.
pause
endlocal & exit /b 1
