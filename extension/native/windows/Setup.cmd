@echo off
setlocal DisableDelayedExpansion
set "compiler=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%compiler%" set "compiler=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%compiler%" (
    echo Missing csc.exe. Repair the Windows .NET Framework 4.x installation and run Setup.cmd again.
    pause
    exit /b 1
)

set "stage=%LOCALAPPDATA%\Ataraxia-%RANDOM%-%RANDOM%"
mkdir "%stage%" || (pause & exit /b 1)
"%compiler%" /nologo /optimize+ /reference:System.Drawing.dll /out:"%stage%\ataraxia-wallpaper-host.exe" "%~dp0WallpaperHost.cs" || goto failed
"%compiler%" /nologo /optimize+ /reference:System.Web.Extensions.dll /out:"%stage%\Setup.exe" "%~dp0Installer.cs" || goto failed
copy /y "%~dp0Uninstall.cmd" "%stage%\" >nul || goto failed
"%stage%\Setup.exe" install
set "result=%errorlevel%"
goto done

:failed
echo Build failed. Extract the entire ZIP and run Setup.cmd again. No installation or registrations changed.
set "result=1"

:done
rmdir /s /q "%stage%"
pause
exit /b %result%
