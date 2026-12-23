@echo off
rem Daily use: backs up, starts the app and opens it. Keep this window open.
cd /d "%~dp0.."
call npm run backup
if errorlevel 1 echo WARNING: the backup failed. Billing still works, but tell whoever looks after this computer.
start "" /b cmd /c "timeout /t 6 /nobreak >nul & start http://localhost:3000"
call npm start
pause
