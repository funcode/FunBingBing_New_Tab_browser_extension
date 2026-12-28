# Install the Ataraxia wallpaper helper on Windows

Use the published Ataraxia extension in Chrome or Edge. You need the .NET Framework 4.x C# compiler (csc.exe) with System.Drawing.dll and System.Web.Extensions.dll. Setup builds the helper on your computer. Run it as the Windows user who uses the browser.

## Install or upgrade

1. Open [GitHub Releases](https://github.com/funcode/FunBingBing_New_Tab_browser_extension/releases). Under **Assets**, download Ataraxia-Wallpaper-Windows.zip.
2. Choose **Extract All** in File Explorer. Use a new folder for each release.
3. Wait for any wallpaper change to finish. In the extracted folder, double-click Setup.cmd. It runs Build.cmd to compile the helper and installer locally. Run setup without administrator privileges.
4. When setup reports success, you can delete the extracted folder. Setup installs the helper and its uninstaller in %LOCALAPPDATA%\Programs\AtaraxiaWallpaperHelper and registers the helper for both browsers.
5. In each browser you use, return to Ataraxia **Setup** and select **Check again**. Allow native messaging when prompted. Turn on **Enable desktop wallpaper** if it is off. Look for **The desktop wallpaper helper is verified.**

The browser starts the helper only to verify it or change the wallpaper. Windows uses the downloaded image directly. Moving or deleting that file can affect your desktop wallpaper.

## Optional setup for an unpacked extension

For a local build you trust, copy its ID from chrome://extensions or edge://extensions. Open a terminal in the extracted folder. Replace EXTENSION_ID below with the 32 lowercase letters shown by the browser (a through p).

    .\Setup.cmd /dev EXTENSION_ID

This keeps both published extensions authorized and adds that one ID for Chrome and Edge. Return to Ataraxia Setup and select **Check again**. A new /dev ID replaces the previous one. Repeat the command when upgrading to keep development access. Double-click Setup.cmd without arguments to restore access to the two published extensions only.

## Retry a failed setup

- If the compiler is missing, repair the Windows .NET Framework 4.x installation. Check for csc.exe under %WINDIR%\Microsoft.NET\Framework64\v4.0.30319 or %WINDIR%\Microsoft.NET\Framework\v4.0.30319.
- If compilation fails, check the compiler message and extract a fresh copy of the entire ZIP. Double-click Setup.cmd again. A failed build leaves the existing helper and browser registrations unchanged.
- If a development or other installation already registers the same helper, remove that registration with its original setup tools before retrying. Setup leaves conflicting registrations and unrecognized files in place.

## Uninstall

Wait for active wallpaper changes to finish. Open %LOCALAPPDATA%\Programs\AtaraxiaWallpaperHelper in File Explorer and double-click Uninstall.cmd.

The uninstaller removes this installation's files and registrations. It keeps downloaded wallpapers and leaves your browser settings alone. Turn off **Enable desktop wallpaper** in each browser to hide the action.

## Files in the ZIP

- **Setup.cmd** starts the local build and runs the installer.
- **Build.cmd** finds the .NET Framework C# compiler and builds the helper and installer on your computer.
- **WallpaperHost.cs** contains the C# code that handles browser requests and changes the desktop wallpaper.
- **Installer.cs** contains the C# code that installs, upgrades, registers and removes the helper.
- **Uninstall.cmd** is the removal script that Setup copies to the installation folder. Run the installed copy.
- **INSTALL.md** is this guide.

## Files in the installation folder

Open %LOCALAPPDATA%\Programs\AtaraxiaWallpaperHelper in File Explorer to find these files.

- **ataraxia-wallpaper-host.exe** runs when the browser checks the helper or asks it to set the wallpaper, then exits.
- **com.idealland.ataraxia_wallpaper.json** tells Chrome and Edge where to find the helper and which extensions may connect.
- **installed-files.json** records file checksums so upgrades and removal can detect changes to installed files.
- **Installer.exe** is the locally compiled installer that Uninstall.cmd uses to remove the helper and its browser registrations.
- **Uninstall.cmd** runs a temporary copy of Installer.exe so it can remove the installed files.
