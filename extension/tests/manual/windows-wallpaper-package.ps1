param([Parameter(Mandatory)][string] $Zip)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:TEMP ([IO.Path]::GetRandomFileName())
$hostName = 'com.idealland.test_' + [IO.Path]::GetRandomFileName()
$keys = foreach ($browser in 'Google\Chrome', 'Microsoft\Edge') {
    "HKCU:\Software\$browser\NativeMessagingHosts\$hostName"
}
$install = Join-Path $root 'Programs\AtaraxiaWallpaperHelper'
$manifest = Join-Path $install "$hostName.json"
$helper = Join-Path $install 'ataraxia-wallpaper-host.exe'
$uninstall = Join-Path $install 'Uninstall.cmd'
$originalLocal = $env:LOCALAPPDATA
$windows = $env:WINDIR
$env:LOCALAPPDATA = $root

function Invoke-Installer($command, [switch] $ExpectFailure, [string[]] $Arguments) {
    'x' | & $command @Arguments
    if (($LASTEXITCODE -ne 0) -ne $ExpectFailure.IsPresent) {
        throw "Unexpected exit code $LASTEXITCODE from $command"
    }
}

function Assert-Installed($devId) {
    foreach ($key in $keys) {
        if ((Get-Item -LiteralPath $key).GetValue('') -ne $manifest) { throw "Wrong registration at $key" }
    }
    $data = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json
    $origins = 'chrome-extension://clpkmadppffkkcmgmebemkdjdgngjdop/', 'chrome-extension://ibldkepeldldkehgclbddbaipkekadfh/'
    if ($devId) { $origins += "chrome-extension://$devId/" }
    $record = Get-Content -LiteralPath (Join-Path $install 'installed-files.json') -Raw | ConvertFrom-Json
    if ($record."$hostName.json" -ne (Get-FileHash -LiteralPath $manifest).Hash) { throw 'Wrong manifest receipt' }
    if ($data.name -ne $hostName -or $data.path -ne $helper -or $data.type -ne 'stdio' -or
        (Compare-Object $origins $data.allowed_origins -CaseSensitive) -or
        ![IO.File]::Exists($helper) -or ![IO.File]::Exists($uninstall)) { throw 'Invalid installation' }
}

try {
    foreach ($version in 'first build', 'upgrade') {
        $source = Join-Path $root $version
        Expand-Archive -LiteralPath $Zip -DestinationPath $source
        $expected = 'Installer.cs', 'WallpaperHost.cs', 'Setup.cmd', 'Build.cmd', 'Uninstall.cmd', 'INSTALL.md'
        if (Compare-Object $expected (Get-ChildItem -LiteralPath $source -Force).Name) { throw 'Unexpected ZIP contents' }
        $path = Join-Path $source 'Installer.cs'
        $text = [IO.File]::ReadAllText($path).Replace('com.idealland.ataraxia_wallpaper', $hostName)
        if (!$text.Contains($hostName)) { throw 'Cannot isolate the test registration' }
        [IO.File]::WriteAllText($path, $text)
        $setup = Join-Path $source 'Setup.cmd'
        $cs = Join-Path $source 'WallpaperHost.cs'
        if ($version -eq 'first build') {
            $output = Join-Path $root 'helper only'
            & (Join-Path $source 'Build.cmd') $output
            if ($LASTEXITCODE -or !(Test-Path -LiteralPath (Join-Path $output 'ataraxia-wallpaper-host.exe')) -or
                (Test-Path -LiteralPath (Join-Path $output 'Setup.exe'))) { throw 'Unexpected standalone build' }
            Add-Content -LiteralPath $cs -Value 'internal class EarlierBuild {}'
        } else {
            $before = (Get-FileHash $helper).Hash
            $code = [IO.File]::ReadAllBytes($cs)
            foreach ($failure in 'missing compiler', 'bad source') {
                if ($failure -eq 'missing compiler') { $env:WINDIR = $root }
                else { [IO.File]::WriteAllText($cs, 'invalid C#') }
                try {
                    Invoke-Installer $setup -ExpectFailure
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
                Invoke-Installer $setup -ExpectFailure
                Assert-Installed
                if ((Get-FileHash $helper).Hash -ne $before) { throw 'Partial upgrade replaced the helper' }
            } finally {
                (Get-Item -LiteralPath $manifest).IsReadOnly = $false
            }
            Set-Item -LiteralPath $keys[1] -Value 'other.json'
            Invoke-Installer $setup -ExpectFailure
            if ((Get-Item -LiteralPath $keys[1]).GetValue('') -ne 'other.json' -or
                (Get-FileHash $helper).Hash -ne $before) { throw 'Setup replaced a conflicting registration or helper' }
            Set-Item -LiteralPath $keys[1] -Value $manifest
        }
        Invoke-Installer $setup
        Remove-Item -LiteralPath $source -Recurse -Force
        Assert-Installed
        if ($before -and (Get-FileHash $helper).Hash -eq $before) { throw 'Old helper still installed' }
    }
    $source = Join-Path $root 'rc1 upgrade'
    Expand-Archive -LiteralPath $Zip -DestinationPath $source
    [IO.File]::WriteAllText((Join-Path $source 'Installer.cs'), $text)
    $setup = Join-Path $source 'Setup.cmd'
    $legacy = Join-Path $install 'Uninstall.ps1'
    $receipt = Join-Path $install 'installed-files.json'
    Remove-Item -LiteralPath $uninstall, (Join-Path $install 'Installer.exe')
    [IO.File]::WriteAllText($legacy, 'rc1')
    $hashes = @{}
    foreach ($file in $helper, $manifest, $legacy) {
        $hashes[[IO.Path]::GetFileName($file)] = (Get-FileHash -LiteralPath $file).Hash
    }
    [IO.File]::WriteAllText($receipt, ($hashes | ConvertTo-Json))
    [IO.File]::WriteAllText($legacy, 'changed')
    Invoke-Installer $setup -ExpectFailure
    if ([IO.File]::ReadAllText($legacy) -ne 'changed') { throw 'Replaced a modified rc.1 uninstaller' }
    [IO.File]::WriteAllText($legacy, 'rc1')
    Invoke-Installer $setup
    Assert-Installed
    if (Test-Path -LiteralPath $legacy) { throw 'Left the old rc.1 uninstaller behind' }

    $devId = 'abcdefghijklmnopabcdefghijklmnop'
    $production = (Get-FileHash $manifest).Hash
    Invoke-Installer $setup -Arguments '/dev', $devId
    Assert-Installed $devId
    $previous = (Get-FileHash $receipt).Hash
    foreach ($invalid in @('/dev'), @('/dev', 'abc'), @('/dev', ('A' * 32)), @('/dev', ('q' * 32)),
        @('/dev', $devId, 'extra'), @('/other', $devId)) {
        Invoke-Installer $setup -Arguments $invalid -ExpectFailure
        Assert-Installed $devId
        if ((Get-FileHash $receipt).Hash -ne $previous) { throw 'Invalid arguments changed the installation' }
    }
    Invoke-Installer $setup -Arguments '/dev', 'clpkmadppffkkcmgmebemkdjdgngjdop'
    Assert-Installed
    $otherId = 'p' * 32
    Invoke-Installer $setup -Arguments '/dev', $otherId
    Assert-Installed $otherId
    Invoke-Installer $setup
    Assert-Installed
    if ((Get-FileHash $manifest).Hash -ne $production) { throw 'Production manifest changed' }
    Invoke-Installer $setup -Arguments '/dev', $devId
    Assert-Installed $devId

    Push-Location $install
    try {
        Invoke-Installer $uninstall
        if ([IO.Directory]::Exists($install) -and (Get-ChildItem -LiteralPath $install -Force)) {
            throw 'Uninstall left files in the open directory'
        }
    } finally {
        Pop-Location
    }
    Invoke-Installer $setup
    Remove-Item -LiteralPath $source -Recurse -Force
    Assert-Installed
    $photo = Join-Path $install 'user.jpg'
    [IO.File]::WriteAllText($photo, 'keep')
    Set-Item -LiteralPath $keys[1] -Value 'other.json'
    Invoke-Installer $uninstall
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
