@echo off
setlocal
title Sahbi (sahbi.tn) - Local test
cd /d "%~dp0"

echo ============================================================
echo   Sahbi (sahbi.tn) - Windows local launcher
echo   App:     http://localhost:3000
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH.
  echo         Install Node.js 22.18 or newer from https://nodejs.org
  echo         then run this file again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm was not found. Reinstall Node.js ^(npm is bundled^).
  pause
  exit /b 1
)

echo [info] Node version:
node --version
echo [info] npm version:
call npm --version
echo.

if not exist node_modules (
  echo [setup] node_modules missing - installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
) else (
  echo [setup] node_modules already present - skipping install.
)

if not exist .env.local (
  if exist .env.local.example (
    copy /y .env.local.example .env.local >nul
  ) else (
    copy /y .env.example .env.local >nul
  )
  echo [setup] Created .env.local from the example - fill in your keys before use.
) else (
  echo [setup] .env.local already exists - keeping it.
)

echo.
echo [check] TypeScript...
call npm run typecheck
if errorlevel 1 goto :failed

echo.
echo [check] Unit tests...
call npm test
if errorlevel 1 goto :failed

echo.
echo [run] Starting the dev server in a new window...
start "Sahbi dev server" cmd /k "npm run dev"
echo [run] Waiting for the server to boot...
timeout /t 8 /nobreak >nul 2>nul || ping -n 9 127.0.0.1 >nul
start "" "http://localhost:3000"
echo.
echo [done] Sahbi is starting. Close the "Sahbi dev server" window to stop it.
echo        If the browser opened too early, refresh the page.
pause
exit /b 0

:failed
echo.
echo [ERROR] A check failed - see the output above.
pause
exit /b 1
