@echo off
rem Creates an account. NINA has to be running: see nina-start.cmd.
setlocal
cd /d "%~dp0"

set /p NINA_USER=User name:
set NINA_ROLE=ADMIN
set /p NINA_ROLE=Role (ADMIN, INSTRUCTOR or STUDENT) [ADMIN]:

docker compose -f compose.app.yml exec app nina account --username "%NINA_USER%" --role "%NINA_ROLE%"
pause
