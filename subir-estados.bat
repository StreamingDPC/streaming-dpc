@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Publicador de Estados de WhatsApp - Streaming DPC
node estrenos-menu.js --whatsapp
if errorlevel 1 (
    echo.
    echo Ocurrio un error al ejecutar el publicador. Revisa el mensaje arriba.
)
echo.
pause
