$ErrorActionPreference = 'Stop'

$hostName = 'com.idealland.ataraxia_wallpaper'
$install = Join-Path $env:LOCALAPPDATA 'Programs\AtaraxiaWallpaperHelper'
$receipt = Join-Path $install 'installed-files.json'
if ($PSScriptRoot -ne $install -or -not [IO.File]::Exists($receipt)) {
    throw "Run the installed Uninstall.ps1 in $install."
}

$hashes = [IO.File]::ReadAllText($receipt) | ConvertFrom-Json
$manifest = Join-Path $install "$hostName.json"
$owned = foreach ($name in 'ataraxia-wallpaper-host.exe', "$hostName.json", 'Uninstall.ps1') {
    if ($hashes.$name -notmatch '^[0-9a-f]{64}$') {
        throw "Unrecognized installation record $receipt"
    }
    $path = Join-Path $install $name
    if ([IO.File]::Exists($path)) {
        if ((Get-FileHash -LiteralPath $path).Hash -eq $hashes.$name) {
            $path
        } else {
            Write-Warning "Kept the changed file at $path"
        }
    }
}

if ($owned -contains $manifest -or -not (Test-Path -LiteralPath $manifest)) {
    foreach ($browser in 'Google\Chrome', 'Microsoft\Edge') {
        $key = "Software\$browser\NativeMessagingHosts\$hostName"
        $registration = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($key, $true)
        if ($registration) {
            try {
                if ($registration.GetValue('') -eq $manifest) {
                    $registration.DeleteValue('')
                    if ($registration.ValueCount -eq 0 -and $registration.SubKeyCount -eq 0) {
                        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($key)
                    }
                }
            } finally {
                $registration.Dispose()
            }
        }
    }
}
foreach ($path in $owned) {
    [IO.File]::Delete($path)
}
[IO.File]::Delete($receipt)
if ([IO.Directory]::GetFileSystemEntries($install).Length -eq 0) {
    [IO.Directory]::Delete($install)
}
'Removed the Ataraxia wallpaper helper. Your downloaded wallpapers remain on disk.'
