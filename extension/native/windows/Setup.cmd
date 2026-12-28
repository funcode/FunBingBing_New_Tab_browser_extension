@echo off
setlocal DisableDelayedExpansion
set "stage=%LOCALAPPDATA%\Ataraxia-%RANDOM%-%RANDOM%"
mkdir "%stage%" || (pause & exit /b 1)
call "%~dp0Build.cmd" "%stage%" /setup || goto failed
copy /y "%~dp0Uninstall.cmd" "%stage%\" >nul || goto failed
"%stage%\Setup.exe" install %*
set "result=%errorlevel%"
goto done

:failed
echo Build failed. Extract the entire ZIP and run Setup.cmd again. No installation or registrations changed.
set "result=1"

:done
rmdir /s /q "%stage%"
pause
exit /b %result%
