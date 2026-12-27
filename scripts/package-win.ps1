#Requires -Version 7.0
param([string]$Revision = 'HEAD')

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Build the Windows archive on Windows.' }

$root = Split-Path $PSScriptRoot
$dist = Join-Path $root 'dist'
$stage = Join-Path $dist ([guid]::NewGuid().ToString())
$bundle = Join-Path $stage 'ibro'
$source = Join-Path $stage 'source.tar'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$npm = (Get-Command npm.cmd -CommandType Application | Select-Object -First 1).Source
$files = 'LICENSE', 'README.md', 'AGENTS.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'docs', 'extension', 'src',
    'scripts/demo.mjs', 'scripts/native.ps1', 'package.json', 'package-lock.json'

New-Item -ItemType Directory -Path $bundle -Force | Out-Null
try {
    $commit = git -C $root rev-parse --verify --end-of-options "$Revision^{commit}"
    if ($LASTEXITCODE) { throw "Cannot resolve $Revision to a commit." }
    git -C $root archive --format=tar --output=$source $commit -- $files
    if ($LASTEXITCODE) { throw 'Cannot archive the selected commit.' }
    tar.exe -xf $source -C $bundle
    if ($LASTEXITCODE) { throw 'Cannot extract the source archive.' }

    $package = Get-Content -Raw (Join-Path $bundle 'package.json') | ConvertFrom-Json
    $name = "ibro-$($package.version)-win-x64.zip"
    if ($package.name -ne 'ibro' -or $package.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected an ibro release version.' }
    $runtime = Join-Path $bundle 'node.exe'
    Copy-Item -LiteralPath $node -Destination $runtime
    $signature = Get-AuthenticodeSignature -LiteralPath $runtime
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )O=OpenJS Foundation(,|$)') {
        throw 'Expected a valid OpenJS Foundation signature on node.exe.'
    }
    $version = & $runtime -p "process.platform + '-' + process.arch + '-' + process.version"
    if ($LASTEXITCODE -or $version -notmatch '^win32-x64-(v24\.\d+\.\d+)$') {
        throw 'Expected a Windows x64 release of Node.js 24.'
    }
    $tag = $Matches[1]
    Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$tag/LICENSE" -OutFile (Join-Path $bundle 'LICENSE.node')

    Push-Location $bundle
    try {
        & $npm ci --omit=dev --ignore-scripts --no-audit --no-fund
        if ($LASTEXITCODE) { throw 'Cannot install production dependencies.' }
        Set-Content -Encoding ascii ibro.cmd '@echo off', '"%~dp0node.exe" "%~dp0src\cli.mjs" %*'
        Set-Content -Encoding ascii demo.cmd '@echo off', '"%~dp0node.exe" "%~dp0scripts\demo.mjs" %*'
        @'
ibro for Windows x64

Extract the entire ZIP into its own folder. Open PowerShell in that folder.
Node.js and dependencies are included. Skip the source setup in README.md.

    .\demo.cmd
    .\ibro.cmd --help

The demo prints the path to a local HTML comparison. It uses fictional prices.
Browser searches require Microsoft Edge. Use only sites you may access.

For optional Ozon and Avito tab sharing, see docs/guide.md and scripts/native.ps1.

For MCP, use the absolute path of this folder's node.exe as the command
and the absolute path to src/mcp.mjs as the first argument.
See docs/guide.md for examples and SECURITY.md for privacy information.
'@ | Set-Content -Encoding ascii START-HERE.txt
    } finally {
        Pop-Location
    }

    $zip = Join-Path $stage $name
    [IO.Compression.ZipFile]::CreateFromDirectory($bundle, $zip)
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
    Set-Content -Encoding ascii -Path "$zip.sha256" -Value "$hash  $name"
    Move-Item -LiteralPath $zip, "$zip.sha256" -Destination $dist -Force
    Write-Output "Built $dist\$name from $commit with Node.js $tag"
} finally {
    if ((Split-Path ([IO.Path]::GetFullPath($stage))) -ne $dist) { throw 'Unexpected build location.' }
    Remove-Item -LiteralPath $stage -Recurse -Force
}
