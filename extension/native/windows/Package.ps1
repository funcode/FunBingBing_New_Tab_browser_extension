param(
    [Parameter(Mandatory)]
    [string] $OutputPath
)

$ErrorActionPreference = 'Stop'

$files = 'Setup.cmd', 'Build.cmd', 'Uninstall.cmd', 'Installer.cs', 'WallpaperHost.cs', 'INSTALL.md'
$sources = foreach ($name in $files) {
    $path = Join-Path $PSScriptRoot $name
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing package file $path"
    }
    $path
}
Compress-Archive -LiteralPath $sources -DestinationPath $OutputPath -Force
