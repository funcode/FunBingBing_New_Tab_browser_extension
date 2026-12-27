$ErrorActionPreference = 'Stop'

$hostName = 'com.idealland.ataraxia_wallpaper'
$install = Join-Path $env:LOCALAPPDATA 'Programs\AtaraxiaWallpaperHelper'
$executable = 'ataraxia-wallpaper-host.exe'
$manifest = Join-Path $install "$hostName.json"
$files = $executable, "$hostName.json", 'Uninstall.ps1'
$receipt = Join-Path $install 'installed-files.json'

$stage = Join-Path $env:LOCALAPPDATA "Ataraxia-$([Guid]::NewGuid())"
try {
    try {
        & (Join-Path $PSScriptRoot 'Build-Helper.ps1') -OutputDirectory $stage | Out-Null
    } catch {
        throw "Build failed. Check the .NET Framework C# compiler (csc.exe), extract the complete ZIP, and run Setup.ps1 again. No installation or registrations changed.`n$_"
    }

    $content = [ordered]@{
        name = $hostName
        description = 'Ataraxia desktop wallpaper helper'
        path = Join-Path $install $executable
        type = 'stdio'
        allowed_origins = @(
            'chrome-extension://clpkmadppffkkcmgmebemkdjdgngjdop/'
            'chrome-extension://ibldkepeldldkehgclbddbaipkekadfh/'
        )
    } | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $stage "$hostName.json"), $content)
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Uninstall.ps1') -Destination $stage

    $previous = $null
    if (Test-Path -LiteralPath $receipt) {
        $previous = [IO.File]::ReadAllText($receipt) | ConvertFrom-Json
        foreach ($name in $files) {
            if ($previous.$name -notmatch '^[0-9a-f]{64}$') {
                throw "Unrecognized installation record $receipt"
            }
        }
    }
    $hashes = [ordered]@{}
    foreach ($name in $files) {
        $path = Join-Path $install $name
        if ((Test-Path -LiteralPath $path) -and
            (-not $previous -or (Get-FileHash -LiteralPath $path).Hash -ne $previous.$name)) {
            throw "Setup will not overwrite an unrecognized file at $path"
        }
        $hashes[$name] = (Get-FileHash -LiteralPath (Join-Path $stage $name)).Hash
    }
    [IO.File]::WriteAllText((Join-Path $stage 'installed-files.json'), ($hashes | ConvertTo-Json))

    $keys = foreach ($browser in 'Google\Chrome', 'Microsoft\Edge') {
        $key = "Software\$browser\NativeMessagingHosts\$hostName"
        $current = "HKCU:\$key"
        if ((Test-Path -LiteralPath "HKLM:\$key") -or
            (Test-Path -LiteralPath "HKLM:\Software\WOW6432Node\$browser\NativeMessagingHosts\$hostName") -or
            ((Test-Path -LiteralPath $current) -and
                (-not $previous -or (Get-Item -LiteralPath $current).GetValue('') -ne $manifest))) {
            throw "Another $browser registration exists for $hostName. Remove it with its original installer before retrying."
        }
        $key
    }

    [IO.Directory]::CreateDirectory($install) | Out-Null
    $installed = @()
    $createdKeys = @()
    try {
        foreach ($name in $files + 'installed-files.json') {
            $source = Join-Path $stage $name
            $path = Join-Path $install $name
            if ([IO.File]::Exists($path)) {
                [IO.File]::Replace($source, $path, (Join-Path $stage "$name.old"))
            } else {
                [IO.File]::Move($source, $path)
            }
            $installed += $name
        }
        foreach ($key in $keys) {
            if (Test-Path -LiteralPath "HKCU:\$key") { continue }
            $registration = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key)
            $createdKeys += $key
            try {
                $registration.SetValue('', $manifest)
            } finally {
                $registration.Dispose()
            }
        }
    } catch {
        foreach ($key in $createdKeys) {
            [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($key)
        }
        foreach ($name in $installed) {
            $path = Join-Path $install $name
            $backup = Join-Path $stage "$name.old"
            if ([IO.File]::Exists($backup)) {
                [IO.File]::Replace($backup, $path, (Join-Path $stage $name))
            } else {
                [IO.File]::Delete($path)
            }
        }
        throw
    }
    "Installed in $install. Return to Ataraxia Setup and select Check again."
} finally {
    if ([IO.Directory]::Exists($stage)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
