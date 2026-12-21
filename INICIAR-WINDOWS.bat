@echo off
cd /d "%~dp0"
title PulseAdvisor v4.1 - Servidor Local
echo ============================================================
echo   PulseAdvisor v4.1 - Arranque Seguro PC e Telemovel
echo ============================================================
echo.
echo Pasta atual: %CD%
echo.
if not exist "package.json" goto :ERR_NO_PKG
where node >nul 2>nul
if errorlevel 1 goto :ERR_NO_NODE
echo Versao do Node.js:
node -v
echo.
if not exist "node_modules\express" goto :DO_INSTALL
goto :RUN_SERVER

:DO_INSTALL
echo A instalar os 4 pacotes gratuitos pela primeira vez...
echo Aguarda 20 a 40 segundos...
echo.
call npm install --no-audit --no-fund
if errorlevel 1 goto :ERR_NPM
echo.
echo Pacotes instalados com sucesso.
echo.

:RUN_SERVER
echo A iniciar o servidor PulseAdvisor...
echo O navegador vai abrir automaticamente assim que o servidor estiver pronto.
echo.
node server.js
echo.
echo ============================================================
echo   O servidor parou. Verifica acima se apareceu alguma mensagem.
echo ============================================================
pause
exit /b 0

:ERR_NO_PKG
echo [ERRO] Nao foi encontrado o ficheiro package.json nesta pasta.
echo Certifica-te de que EXTRAISTE o ficheiro ZIP para uma pasta normal.
pause
exit /b 1

:ERR_NO_NODE
echo [ERRO] O Node.js nao foi encontrado neste computador.
echo Instala a versao LTS em https://nodejs.org e reinicia o PC.
pause
exit /b 1

:ERR_NPM
echo [ERRO] Falha durante npm install. Verifica a tua ligacao a internet.
pause
exit /b 1
