#Requires -Version 7.0
[CmdletBinding(DefaultParameterSetName = 'Install')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Install')]
    [ValidatePattern('\A[a-p]{32}\z', Options = 'None')]
    [string]$ExtensionId,
    [Parameter(ParameterSetName = 'Install')]
    [ValidatePattern('\A[a-z0-9][a-z0-9_-]{0,39}\z', Options = 'None')]
    [string]$Profile = 'shopping',
    [Parameter(ParameterSetName = 'Install')]
    [ValidatePattern('\A[\p{L}\p{N} ._-]{1,80}\z')]
    [string]$Collection = 'Edge captures',
    [Parameter(Mandatory, ParameterSetName = 'Remove')]
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$name = 'org.ibro.capture'
$description = 'ibro Edge capture'
$key = "Software\Microsoft\Edge\NativeMessagingHosts\$name"

function New-Launcher([string]$Node, [string]$HostPath) {
    # Edge supplies the extension origin and, on Windows, a parent window handle.
    $nodeLiteral = $Node.Replace('%', '%%')
    $hostLiteral = $HostPath.Replace('%', '%%')
    $command = @"
@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
"$nodeLiteral" "$hostLiteral" --extension-id "$ExtensionId" --profile "$Profile" --collection "$Collection" %*
"@
    return $command -replace '\r?\n', "`r`n"
}

function New-Manifest([string]$Launcher) {
    return [ordered]@{
        name = $name
        description = $description
        path = $Launcher
        type = 'stdio'
        allowed_origins = @("chrome-extension://$ExtensionId/")
    } | ConvertTo-Json
}

function Test-Registration([string]$Manifest, [string]$Launcher) {
    $registration = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($key)
    if (!$registration) { return $false }
    try {
        if ($registration.SubKeyCount -or $registration.ValueCount -ne 1 -or
            $registration.GetValue('') -cne $Manifest) { throw 'Another native host uses this name.' }
    } finally {
        $registration.Dispose()
    }
    $existing = Get-Content -LiteralPath $Manifest -Raw | ConvertFrom-Json
    if ($existing.name -cne $name -or $existing.description -cne $description -or
        $existing.path -cne $Launcher -or $existing.type -cne 'stdio' -or
        $existing.allowed_origins.Count -ne 1 -or $existing.allowed_origins[0] -cnotmatch '\Achrome-extension://[a-p]{32}/\z') {
        throw 'Another native host uses this name.'
    }
    return $true
}

if ($MyInvocation.InvocationName -eq '.') { return }
if (!$IsWindows) { throw 'Edge native messaging setup requires Windows.' }
$folder = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ibro\native'
$manifest = Join-Path $folder "$name.json"
$launcher = Join-Path $folder "$name.cmd"
$registered = Test-Registration $manifest $launcher
if ($Uninstall) {
    if ($registered) {
        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($key)
        Remove-Item -LiteralPath $launcher, $manifest
    }
    return
}
if ($Collection.Trim() -cne $Collection) { throw 'Remove leading or trailing spaces from the collection.' }
$root = Split-Path $PSScriptRoot
$hostPath = (Get-Item -LiteralPath (Join-Path $root 'src\native.mjs')).FullName
$node = Join-Path $root 'node.exe'
if (!(Test-Path -LiteralPath $node -PathType Leaf)) {
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
}
$command = New-Launcher $node $hostPath
$configuration = New-Manifest $launcher
if ($registered) {
    if ((Get-Content -LiteralPath $launcher -Raw) -cne $command -or
        (Get-Content -LiteralPath $manifest -Raw) -cne $configuration) {
        throw 'Run native.ps1 -Uninstall before changing the registration.'
    }
    return
}
[IO.Directory]::CreateDirectory($folder) | Out-Null
foreach ($path in $folder, (Split-Path $folder)) {
    if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Expected a local native host directory.'
    }
}
$created = @()
try {
    foreach ($file in $launcher, $manifest) {
        $stream = [IO.File]::Open($file, 'CreateNew', 'Write', 'None')
        $created += $file
        try {
            $content = if ($file -eq $launcher) { $command } else { $configuration }
            $stream.Write([Text.Encoding]::UTF8.GetBytes($content))
        } finally {
            $stream.Dispose()
        }
    }
    $registration = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key)
    try {
        if ($registration.ValueCount -or $registration.SubKeyCount) { throw 'Another native host uses this name.' }
        $registration.SetValue('', $manifest, 'String')
    } finally {
        $registration.Dispose()
    }
} catch {
    if ($created.Count) { Remove-Item -LiteralPath $created }
    throw
}
Write-Output "Registered $name for $ExtensionId in Edge. Destination: $Profile / $Collection"
