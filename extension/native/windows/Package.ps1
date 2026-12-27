param(
    [Parameter(Mandatory)]
    [string] $OutputPath
)

$ErrorActionPreference = 'Stop'

$files = 'WallpaperHost.cs', 'Build-Helper.ps1', 'Setup.ps1', 'Uninstall.ps1', 'INSTALL.md'
$sources = foreach ($name in $files) {
    $path = Join-Path $PSScriptRoot $name
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing package file $path"
    }
    $path
}
Compress-Archive -LiteralPath $sources -DestinationPath $OutputPath -Force
