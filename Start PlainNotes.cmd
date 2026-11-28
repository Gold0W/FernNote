@echo off
rem Double-click to start PlainNotes. Needs the built app next to it.
set "APP=%~dp0dist\plainnotes\plainnotes-win_x64.exe"
if not exist "%APP%" (
  echo PlainNotes is not built yet.
  echo.
  echo Run this once from the project folder, then double-click me again:
  echo     npm run dist
  echo.
  pause
  exit /b 1
)
start "" "%APP%"
