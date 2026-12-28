@echo off
rem RawaQ AI installer for Windows CMD. Installs the rawaq command from npm, then runs "rawaq install".
rem Database: set RAWAQ_ADMIN_DATABASE_URL or RAWAQ_DATABASE_URL before running.
setlocal
where node >nul 2>nul || (echo Missing: node. Install Node.js 22 or newer first. & exit /b 1)
where npm >nul 2>nul || (echo Missing: npm. Install Node.js 22 or newer first. & exit /b 1)
for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set MAJOR=%%v
if %MAJOR% LSS 22 (echo Node.js 22 or newer is required. & exit /b 1)
if "%RAWAQ_NPM_PREFIX%"=="" set RAWAQ_NPM_PREFIX=%LOCALAPPDATA%\rawaq-npm
echo Installing rawaq-ai into %RAWAQ_NPM_PREFIX% (no system-wide changes)...
call npm install --global --prefix "%RAWAQ_NPM_PREFIX%" rawaq-ai || exit /b 1
set PATH=%RAWAQ_NPM_PREFIX%;%PATH%
if "%RAWAQ_ADMIN_DATABASE_URL%%RAWAQ_DATABASE_URL%"=="" (
  echo Installed. Set RAWAQ_ADMIN_DATABASE_URL or RAWAQ_DATABASE_URL, then run: rawaq install
) else (
  call rawaq install || exit /b 1
)
echo Add to your user PATH: %RAWAQ_NPM_PREFIX%
endlocal
