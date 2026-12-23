@echo off
rem Run once to set up, and again after an update.
cd /d "%~dp0.."
where node >nul 2>nul || (echo Install Node.js LTS from https://nodejs.org first, then run this again. & pause & exit /b 1)
node scripts\setup.mjs
pause
