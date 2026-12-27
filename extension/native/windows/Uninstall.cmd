@echo off
setlocal DisableDelayedExpansion
if /i not "%~dp0"=="%LOCALAPPDATA%\Programs\AtaraxiaWallpaperHelper\" (
    echo Run the installed "%LOCALAPPDATA%\Programs\AtaraxiaWallpaperHelper\Uninstall.cmd".
    pause
    exit /b 1
)

cd /d "%LOCALAPPDATA%" || (pause & exit /b 1)
set "stage=%LOCALAPPDATA%\Ataraxia-%RANDOM%-%RANDOM%"
mkdir "%stage%" || (pause & exit /b 1)
copy /y "%~dp0Installer.exe" "%stage%\" >nul || (rmdir "%stage%" & pause & exit /b 1)
rem Close this batch file before the installer removes it.
2>nul (goto) & (
    "%stage%\Installer.exe" uninstall
    if errorlevel 1 (
        rmdir /s /q "%stage%"
        pause
        exit /b 1
    )
    rmdir /s /q "%stage%"
    pause
    exit /b 0
)
