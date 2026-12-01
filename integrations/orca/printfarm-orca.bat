@echo off
rem PrintFarm OS - Orca Slicer / PrusaSlicer post-processing hook.
rem Orca appends the sliced G-code path as the first argument.
setlocal
if "%~1"=="" exit /b 0

where curl.exe >nul 2>&1
if errorlevel 1 (
  echo [PrintFarm OS] curl.exe not found - Windows 10 1803 or newer is required.
  exit /b 0
)

set "PF_PORT=%PRINTFARM_BRIDGE_PORT%"
if "%PF_PORT%"=="" set "PF_PORT=7788"

curl.exe -s -m 4 --noproxy "*" -X POST -H "X-PrintFarm-Bridge: 1" -H "Content-Type: text/plain" --data-binary "%~1" "http://127.0.0.1:%PF_PORT%/api/jobs" >nul 2>&1

rem Always succeed: a closed app must never fail a slice.
exit /b 0
