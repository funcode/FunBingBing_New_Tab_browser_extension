@echo off
setlocal DisableDelayedExpansion
set "compiler=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%compiler%" set "compiler=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%compiler%" (
    echo Missing csc.exe. Repair the Windows .NET Framework 4.x installation and retry.
    exit /b 1
)

if "%~1"=="" (
    echo Usage: Build.cmd output-directory [/setup]
    exit /b 1
)
if not exist "%~f1\" (mkdir "%~f1" || exit /b 1)
"%compiler%" /nologo /optimize+ /reference:System.Drawing.dll /out:"%~f1\ataraxia-wallpaper-host.exe" "%~dp0WallpaperHost.cs" || exit /b 1
if /i "%~2"=="/setup" (
    "%compiler%" /nologo /optimize+ /reference:System.Web.Extensions.dll /out:"%~f1\Setup.exe" "%~dp0Installer.cs" || exit /b 1
)
exit /b 0
