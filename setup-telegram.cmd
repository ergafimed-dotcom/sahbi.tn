@echo off
chcp 65001 >nul
title Sahbi - Telegram setup
cd /d "%~dp0"
node scripts\telegram-setup.mjs
echo.
pause
