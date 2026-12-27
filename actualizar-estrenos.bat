@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Sincronizador de Estrenos Streaming DPC
node estrenos-menu.js
if errorlevel 1 (
    echo.
    echo Ocurrio un error al ejecutar el menu. Revisa el mensaje arriba.
)
echo.
pause
