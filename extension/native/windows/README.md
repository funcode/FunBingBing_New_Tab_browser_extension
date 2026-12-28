# Verify the Windows desktop wallpaper helper

Run the following commands from the extension root in Windows PowerShell. The build uses the .NET Framework C# compiler that ships with Windows.

```powershell
$output = Join-Path $env:TEMP "ataraxia-wallpaper-$([Guid]::NewGuid())"
.\native\windows\Build.cmd $output
if ($LASTEXITCODE) { throw 'Helper build failed' }
$helper = Join-Path $output 'ataraxia-wallpaper-host.exe'
node .\tests\manual\windows-wallpaper-host.mjs $helper
```

`Build.cmd` creates the output directory and compiles only the helper. `Setup.cmd` calls the same script with the `/setup` argument to compile `Setup.exe` in its staging directory too.

Run the controlled display checks from PowerShell 7 or Windows PowerShell. The command starts Windows PowerShell explicitly because the assembly references target .NET Framework. The checks cover Fill already being set, a Fill error, a display error, disconnected monitors, and a closed connection before acceptance without changing the desktop.

```powershell
powershell.exe -NoProfile -Command '
    Add-Type -ErrorAction Stop -Path .\native\windows\WallpaperHost.cs, .\native\windows\WallpaperHostChecks.cs -ReferencedAssemblies System.Drawing.dll, System.Core.dll
    [WallpaperHostChecks]::Run($env:TEMP)
'
```

To exercise Setup in Chromium with a disposable profile, run `node .\tests\manual\windows-wallpaper-setup.mjs`. The test seeds native messaging permission, restores the production manifest, and records the real helper and silent host process results in `output/native-acceptance/wallpaper-setup.json`.

Run `node .\tests\manual\windows-wallpaper-apply.mjs` from an interactive Windows session with a static wallpaper. The test temporarily changes the wallpaper, verifies the saved image path and Fill on each connected display, then restores the original wallpaper. It also runs a test build that pauses after acceptance so it can close the source tab before the Windows calls. It records both results in `output/native-acceptance/wallpaper-apply.json`.

Run the Windows outcome check with Chrome, Windows Node, and the project's Playwright dependency installed.

```powershell
node .\tests\manual\windows-wallpaper-outcomes.mjs
```

The check uses a disposable Chrome profile, a test-specific native host registration, and a controlled pause in place of the Windows wallpaper API call. It verifies standalone downloads during a pending desktop apply and rejection of corrupt or missing images. It forces Chrome to launch the helper through cmd.exe, verifies that the stalled helper exits after the 30-second deadline, and checks an explicit retry. Results are recorded in `output/native-acceptance/wallpaper-outcomes.json` for reuse in [#163](https://github.com/funcode/FunBingBing/issues/163).

## Connect the unpacked extension

Load the extension unpacked from `chrome://extensions` or `edge://extensions` and copy its ID. To authorize this build alongside the published extensions, run these commands from the extension root.

```powershell
$id = Read-Host 'Unpacked extension ID'
.\native\windows\Setup.cmd /dev $id
```

Select **Check again** in Ataraxia Setup. The [installation guide](./INSTALL.md) explains how to replace or remove the extra ID. Setup updates the installation receipt, so you can upgrade or uninstall without editing the manifest.

### Register a standalone test build instead

Use this alternative only when the installed helper is absent. Enter the unpacked ID for `$id` and select the corresponding browser for `$browser`.

```powershell
$id = Read-Host 'Unpacked extension ID'
$browser = 'Chrome' # Use 'Edge' for Microsoft Edge.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\windows\Register-DevelopmentHost.ps1 -Browser $browser -HelperPath $helper -ExtensionId $id
```

The script registers one allowed origin under the selected browser's current-user Native Messaging registry key. It refuses to replace an existing registration at that key or shadow a machine-wide registration for the selected browser. The manifest points at the built executable in `$output`. [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), [Edge Native Messaging](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging).

In Ataraxia Setup, turn on desktop wallpaper integration and allow the native messaging permission when prompted. **Check again** starts another verification. After testing, remove the development registration with the same browser, helper path, and extension ID.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\windows\Register-DevelopmentHost.ps1 -Browser $browser -HelperPath $helper -ExtensionId $id -Remove
Remove-Item -LiteralPath $output -Recurse
```

If you registered both browsers, remove each registration before deleting the build directory. For the published Chrome and Edge extensions, follow the [Windows setup instructions](./INSTALL.md).

## Release the Windows helper

The [Windows release workflow](../../../.github/workflows/release-windows-wallpaper.yml) runs when you push a new `wallpaper-windows-v*` tag. Tag the reviewed commit on `plan9` that contains the workflow. The tag determines which source files ship.

Run these commands from the repository root after committing your changes. Replace the example tag with a new version.

```powershell
git switch plan9
git status --short
$tag = 'wallpaper-windows-v0.1.0-rc.3'
git tag $tag
git push origin "refs/tags/$tag"
```

A suffix such as `-rc.3` creates a prerelease. A plain version such as `wallpaper-windows-v0.1.0` creates a stable release. Neither changes the repository's **Latest** release.

The Windows runner packages `Ataraxia-Wallpaper-Windows.zip`, tests installation, upgrades and removal, then publishes the ZIP with its SHA-256 in the release notes. The final step downloads the public asset anonymously and checks its hash. Check the [workflow run](https://github.com/funcode/FunBingBing_New_Tab_browser_extension/actions/workflows/release-windows-wallpaper.yml) and [GitHub Releases](https://github.com/funcode/FunBingBing_New_Tab_browser_extension/releases) before announcing the release.

If the download check fails, the release may already be public. Check the published file against the recorded checksum. Use a new tag for a corrected package. The workflow does not overwrite an existing release.

### Test the package locally

From the extension root, build and test the source archive in Windows PowerShell.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\windows\Package.ps1 -OutputPath .\Ataraxia-Wallpaper-Windows.zip
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\manual\windows-wallpaper-package.ps1 -Zip .\Ataraxia-Wallpaper-Windows.zip
```

## Protocol version 1

The host name is `com.idealland.ataraxia_wallpaper`. Windows frames each UTF-8 JSON payload with a four-byte little-endian byte count. Each host process reads one request of up to 1,024 bytes, writes its framed replies to stdout, and exits. Unsupported requests and malformed or incomplete frames receive no reply.

Setup sends this request.

```json
{"type":"verify","protocolVersion":1}
```

The compatibility response must advertise `canApplyWallpaper: true`.

```json
{"type":"compatibility","protocolVersion":1,"compatible":true,"canApplyWallpaper":true}
```

The desktop action opens a separate native connection and sends the completed browser download's absolute filename.

```json
{"type":"apply","protocolVersion":1,"path":"C:\\Users\\Example\\Downloads\\wallpaper.jpg"}
```

The host sends the same compatibility reply on that connection. It validates the saved JPEG or PNG and returns a terminal result with status `file-error` if it cannot open or decode the image. Otherwise it sends `{"type":"accepted"}` before changing the desktop. The terminal frame is `{"type":"result","status":"applied"}` on complete success. Status `partial` means Windows reported a change but some part of the operation failed. Status `failed` means Windows did not confirm any change. The host uses the saved image in place and leaves it on disk.

The worker waits up to five seconds for compatibility and up to 30 seconds after compatibility for the terminal result. A missing terminal result after compatibility ends the pending operation, closes the native port, and shows the unconfirmed result. The helper watches native input during the apply request and terminates itself if the browser disconnects while the helper is stalled.

The operation connection provides the compatibility result for that job. Failure to establish compatibility clears Last-known helper availability. After compatibility is established, OS errors and a missing terminal reply preserve availability. Save and notification errors also preserve the hint.
