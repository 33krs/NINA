@echo off
rem Starts NINA with Docker Desktop and trusts its certificate on this account.
setlocal
cd /d "%~dp0"

docker info >nul 2>&1
if errorlevel 1 (
  echo Docker Desktop is not running. Open it, wait until it is ready and try again.
  goto failed
)

rem Picks up a new version. Without internet the installed one still starts.
echo Preparing NINA. The first time takes several minutes.
docker compose -f compose.app.yml build || (
  echo Could not update NINA. Trying the version already installed, if any.
  timeout /t 10
)

docker compose -f compose.app.yml up -d --wait
if errorlevel 1 goto failed

docker compose -f compose.app.yml cp app:/var/lib/nina/keys/tls-cert.pem nina-cert.pem
if errorlevel 1 goto failed
rem Windows asks to confirm a certificate it does not have yet.
rem A cancelled confirmation returns a negative code, which || also catches.
certutil -user -addstore Root nina-cert.pem >nul || (
  echo The certificate was not trusted: the browser will show a warning.
  timeout /t 15
)

start "" https://localhost:3001/app/patients
exit /b 0

:failed
echo NINA did not start. See the messages above.
pause
exit /b 1
