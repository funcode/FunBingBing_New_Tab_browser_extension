param(
    [Parameter(Mandatory)]
    [ValidateSet('Chrome', 'Edge')]
    [string] $Browser,

    [Parameter(Mandatory)]
    [string] $HelperPath,

    [Parameter(Mandatory)]
    [ValidatePattern('\A[a-p]{32}\z', Options = [Text.RegularExpressions.RegexOptions]::None)]
    [string] $ExtensionId,

    [switch] $Remove
)

$ErrorActionPreference = 'Stop'

$hostName = 'com.idealland.ataraxia_wallpaper'
$browserKey = @{ Chrome = 'Google\Chrome'; Edge = 'Microsoft\Edge' }[$Browser]
$registryRoot = "Software\$browserKey\NativeMessagingHosts"
$registryPath = "HKCU:\$registryRoot\$hostName"

function New-DevelopmentManifest($helper, $id) {
    $executable = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($helper)
    $directory = [IO.Path]::GetDirectoryName($executable)
    [PSCustomObject]@{
        Executable = $executable
        Path = Join-Path $directory "$hostName.development.$($Browser.ToLowerInvariant()).$id.json"
        Content = [ordered]@{
            name = $hostName
            description = 'Ataraxia wallpaper development helper'
            path = $executable
            type = 'stdio'
            allowed_origins = @("chrome-extension://$id/")
        } | ConvertTo-Json -Compress
    }
}

function Get-ManifestStatus($path, [switch] $MachineWide) {
    if (-not $path) {
        return 'The manifest path is missing. The registration was left in place.'
    }
    if (-not [IO.File]::Exists($path)) {
        return 'The registered manifest is missing. The registration was left in place.'
    }

    try {
        $content = [IO.File]::ReadAllText($path)
        $current = $content | ConvertFrom-Json
        if ($current.allowed_origins[0] -cmatch '\Achrome-extension://([a-p]{32})/\z') {
            $id = $Matches[1]
            $expected = New-DevelopmentManifest $current.path $id
            if ($path -eq $expected.Path -and $content -ceq $expected.Content) {
                if ($MachineWide) {
                    return 'The machine-wide development registration was left in place.'
                }
                $quotedHelper = [System.Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($expected.Executable)
                return "To remove it, rerun this script with -Browser $Browser -HelperPath '$quotedHelper' -ExtensionId $id -Remove"
            }
        }
    } catch {
        return 'The registered manifest is unrecognized because it could not be read or parsed. The registration was left in place.'
    }
    return 'The registered manifest is unrecognized. The registration was left in place.'
}

$requested = New-DevelopmentManifest $HelperPath $ExtensionId
$executable = $requested.Executable
$manifestPath = $requested.Path
$manifest = $requested.Content

$registered = Test-Path -LiteralPath $registryPath
if ($registered) {
    $currentPath = (Get-Item -LiteralPath $registryPath).GetValue('')
}

$manifestExists = [IO.File]::Exists($manifestPath)
$differentRegistration = $registered -and $currentPath -ne $manifestPath
if ($differentRegistration -or ($manifestExists -and [IO.File]::ReadAllText($manifestPath) -cne $manifest)) {
    if ($registered) {
        throw "$Browser already has a different per-user registration (HKCU) for $hostName. Manifest: $currentPath`n$(Get-ManifestStatus $currentPath)"
    }
    throw "The manifest path already contains a different file: $manifestPath"
}

if ($Remove) {
    if ($registered) {
        Remove-Item -LiteralPath $registryPath
    }
    if ($manifestExists) {
        [IO.File]::Delete($manifestPath)
    }
    return
}

if (-not [IO.File]::Exists($executable) -or [IO.Path]::GetExtension($executable) -ne '.exe') {
    throw "Build the helper executable before registering it: $executable"
}

foreach ($key in "HKLM:\$registryRoot\$hostName", "HKLM:\Software\WOW6432Node\$browserKey\NativeMessagingHosts\$hostName") {
    if (Test-Path -LiteralPath $key) {
        $currentPath = (Get-Item -LiteralPath $key).GetValue('')
        throw "$Browser already has a machine-wide registration ($key). Manifest: $currentPath`n$(Get-ManifestStatus $currentPath -MachineWide)"
    }
}

$createdManifest = $false
try {
    if (-not $manifestExists) {
        $file = [IO.File]::Open($manifestPath, [IO.FileMode]::CreateNew)
        $createdManifest = $true
        try {
            $bytes = [Text.Encoding]::UTF8.GetBytes($manifest)
            $file.Write($bytes, 0, $bytes.Length)
        } finally {
            $file.Dispose()
        }
    }
    if (-not $registered) {
        [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($registryRoot).Dispose()
        New-Item -Path $registryPath -Value $manifestPath | Out-Null
    }
} catch {
    if ($createdManifest) {
        [IO.File]::Delete($manifestPath)
    }
    throw
}
$manifestPath
