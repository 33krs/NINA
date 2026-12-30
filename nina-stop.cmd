@echo off
rem Stops NINA. The data stays.
cd /d "%~dp0"
docker compose -f compose.app.yml stop
pause
