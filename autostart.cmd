@echo off
rem Run the server in the background every time you log in to Windows,
rem so cloud images and weather data keep being collected.
rem   autostart.cmd on      add a shortcut to your Startup folder
rem   autostart.cmd off     remove it
rem   autostart.cmd         show whether it is on
rem The shortcut runs %LOCALAPPDATA%\SatelliteTracker\autostart.vbs, which
rem starts the newest SatelliteTracker-<version>-win-x64 folder next to this
rem one. To upgrade, just unzip the new version beside the old one: no need
rem to run "autostart.cmd on" again.
rem The computer must stay awake: nothing is collected while it sleeps.
setlocal
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\SatelliteTracker.lnk"
set "APPDIR=%LOCALAPPDATA%\SatelliteTracker"
set "DIR=%~dp0"
if "%DIR:~-1%"=="\" set "DIR=%DIR:~0,-1%"

if /i "%~1"=="on" goto on
if /i "%~1"=="off" goto off
if exist "%LNK%" (echo Autostart is ON: %LNK%) else (echo Autostart is OFF. Run "autostart.cmd on" to turn it on.)
goto end

:on
rem Root = the folder holding the version folders. When the zip was unzipped
rem into a folder of the same name (X\X), go up one more level.
powershell -NoProfile -Command "$d = $env:DIR; $r = Split-Path $d; if ((Split-Path $r -Leaf) -eq (Split-Path $d -Leaf)) { $r = Split-Path $r }; New-Item -ItemType Directory -Force $env:APPDIR | Out-Null; Copy-Item (Join-Path $d 'autostart.vbs') (Join-Path $env:APPDIR 'autostart.vbs') -Force; $s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); $s.TargetPath = \"$env:SystemRoot\System32\wscript.exe\"; $s.Arguments = '\"' + $env:APPDIR + '\autostart.vbs\" \"' + $r + '\" \"' + $d + '\"'; $s.WorkingDirectory = $env:APPDIR; $s.Description = 'Satellite tracker server (starts the newest version, collects cloud and weather data)'; $s.Save(); Write-Host ('Versions are looked for in: ' + $r)"
if exist "%LNK%" (echo Autostart is ON. The newest version will start in the background when you log in.) else (echo Failed to create %LNK%)
goto end

:off
if exist "%LNK%" del "%LNK%"
if exist "%APPDIR%\autostart.vbs" del "%APPDIR%\autostart.vbs"
echo Autostart is OFF.

:end
endlocal
