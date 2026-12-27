param([Parameter(Mandatory)][string] $Zip)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:TEMP "ataraxia-package-$([Guid]::NewGuid())"
$hostName = 'com.idealland.test_' + [Guid]::NewGuid().ToString('N')
$keys = foreach ($browser in 'Google\Chrome', 'Microsoft\Edge') {
    "HKCU:\Software\$browser\NativeMessagingHosts\$hostName"
}
$install = Join-Path $root 'Programs\AtaraxiaWallpaperHelper'
$manifest = Join-Path $install "$hostName.json"
$helper = Join-Path $install 'ataraxia-wallpaper-host.exe'
$uninstall = Join-Path $install 'Uninstall.ps1'
$originalLocal = $env:LOCALAPPDATA
$windows = $env:WINDIR
$env:LOCALAPPDATA = $root

function Assert-Installed {
    foreach ($key in $keys) {
        if ((Get-Item -LiteralPath $key).GetValue('') -ne $manifest) { throw "Wrong registration at $key" }
    }
    $data = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json
    $origins = 'chrome-extension://clpkmadppffkkcmgmebemkdjdgngjdop/', 'chrome-extension://ibldkepeldldkehgclbddbaipkekadfh/'
    if ($data.name -ne $hostName -or $data.path -ne $helper -or $data.type -ne 'stdio' -or
        (Compare-Object $origins $data.allowed_origins -CaseSensitive) -or
        ![IO.File]::Exists($helper) -or ![IO.File]::Exists($uninstall)) { throw 'Invalid installation' }
}

try {
    foreach ($version in 'first build', 'upgrade') {
        $source = Join-Path $root $version
        Expand-Archive -LiteralPath $Zip -DestinationPath $source
        $expected = 'Build-Helper.ps1', 'WallpaperHost.cs', 'Setup.ps1', 'Uninstall.ps1', 'INSTALL.md'
        if (Compare-Object $expected (Get-ChildItem -LiteralPath $source -Force).Name) { throw 'Unexpected ZIP contents' }
        foreach ($file in 'Setup.ps1', 'Uninstall.ps1') {
            $path = Join-Path $source $file
            $text = [IO.File]::ReadAllText($path).Replace('com.idealland.ataraxia_wallpaper', $hostName)
            if (!$text.Contains($hostName)) { throw 'Cannot isolate the test registration' }
            [IO.File]::WriteAllText($path, $text)
        }
        $setup = Join-Path $source 'Setup.ps1'
        $cs = Join-Path $source 'WallpaperHost.cs'
        if ($version -eq 'first build') {
            Add-Content -LiteralPath $cs -Value 'internal class EarlierBuild {}'
        } else {
            $before = (Get-FileHash $helper).Hash
            $code = [IO.File]::ReadAllBytes($cs)
            foreach ($failure in 'missing compiler', 'bad source') {
                if ($failure -eq 'missing compiler') { $env:WINDIR = $root }
                else { [IO.File]::WriteAllText($cs, 'invalid C#') }
                try {
                    & $setup
                    throw "Unexpected success with $failure"
                } catch {
                    if ($_.Exception.Message -notlike '*Build failed*') { throw }
                } finally {
                    $env:WINDIR = $windows
                    [IO.File]::WriteAllBytes($cs, $code)
                }
                Assert-Installed
                if ((Get-FileHash $helper).Hash -ne $before) { throw "Helper changed after $failure" }
                "Preserved installation after $failure"
            }
            (Get-Item -LiteralPath $manifest).IsReadOnly = $true
            try {
                & $setup
                throw 'Unexpected upgrade with a read-only manifest'
            } catch [System.Management.Automation.MethodInvocationException] {
                Assert-Installed
                if ((Get-FileHash $helper).Hash -ne $before) { throw "Partial upgrade replaced the helper: $_" }
            } finally {
                (Get-Item -LiteralPath $manifest).IsReadOnly = $false
            }
        }
        & $setup
        Remove-Item -LiteralPath $source -Recurse -Force
        Assert-Installed
        if ($before -and (Get-FileHash $helper).Hash -eq $before) { throw 'Old helper still installed' }
    }
    $photo = Join-Path $install 'user.jpg'
    [IO.File]::WriteAllText($photo, 'keep')
    Set-Item -LiteralPath $keys[1] -Value 'other.json'
    & $uninstall
    if ((Test-Path -LiteralPath $keys[0]) -or (Get-Item -LiteralPath $keys[1]).GetValue('') -ne 'other.json' -or
        [IO.File]::ReadAllText($photo) -ne 'keep' -or (Get-ChildItem -LiteralPath $install -Force).Name -ne 'user.jpg') {
        throw 'Uninstall did not preserve ownership'
    }
    'Windows ZIP lifecycle passed'
} finally {
    $env:LOCALAPPDATA = $originalLocal
    foreach ($key in $keys) {
        if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key }
    }
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}
