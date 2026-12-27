# Install the Ataraxia wallpaper helper on Windows

Use the published Ataraxia extension in Chrome or Edge. You need Windows PowerShell 5.1 and the .NET Framework 4.x C# compiler (`csc.exe`) with `System.Drawing.dll`. Setup builds the helper on your computer. Run it as the Windows user who uses the browser.

## Install or upgrade

1. Open [GitHub Releases](https://github.com/funcode/FunBingBing_New_Tab_browser_extension/releases). Under **Assets**, download `Ataraxia-Wallpaper-Windows.zip`.
2. Choose **Extract All** in File Explorer. Use a new folder for each release.
3. Open the extracted folder that contains `Setup.ps1`. Type `powershell` in the File Explorer address bar and press Enter.
4. Wait for any wallpaper change to finish. Run this command in PowerShell.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Setup.ps1
   ```

5. When setup reports success, you can delete the extracted folder. Setup installs the helper and its uninstaller in `%LOCALAPPDATA%\Programs\AtaraxiaWallpaperHelper` and registers the helper for both browsers.
6. In each browser you use, return to Ataraxia **Setup** and select **Check again**. Allow native messaging when prompted. Turn on **Enable desktop wallpaper** if it is off. Look for **The desktop wallpaper helper is verified.**

The browser starts the helper only to verify it or change the wallpaper. Windows uses the downloaded image directly. Moving or deleting that file can affect your desktop wallpaper.

## Retry a failed setup

- If the compiler is missing, repair the Windows .NET Framework 4.x installation. Check for `csc.exe` under `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319` or `%WINDIR%\Microsoft.NET\Framework\v4.0.30319`.
- If compilation fails, check the compiler message and extract a fresh copy of the entire ZIP. Run the setup command again. A failed build leaves the existing helper and browser registrations unchanged.
- If a development or other installation already registers the same helper, remove that registration with its original setup tools before retrying. Setup leaves conflicting registrations and unrecognized files in place.

## Uninstall

Wait for active wallpaper changes to finish. Run the installed uninstaller in PowerShell.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\AtaraxiaWallpaperHelper\Uninstall.ps1"
```

The uninstaller removes this installation's files and registrations. It keeps downloaded wallpapers and leaves your browser settings alone. Turn off **Enable desktop wallpaper** in each browser to hide the action.
