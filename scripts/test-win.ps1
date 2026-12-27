#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Zip
)

$ErrorActionPreference = 'Stop'
$archive = (Get-Item -LiteralPath $Zip).FullName
$expected = (Get-Content -LiteralPath "$archive.sha256" -Raw).Split(' ')[0]
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) { throw 'Archive checksum mismatch.' }
$scratch = Join-Path ([IO.Path]::GetTempPath()) "ibro smoke $([guid]::NewGuid())"
$originalPath = $env:Path
$originalAppData = $env:LOCALAPPDATA
$originalNodePath = $env:NODE_PATH

function Invoke-Launcher([string]$Command) {
    $output = Join-Path $scratch 'stdout.txt'
    $process = Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" -ArgumentList "/d /c $Command" `
        -WorkingDirectory $root -RedirectStandardOutput $output -PassThru -NoNewWindow
    try {
        if (-not $process.WaitForExit(30000)) {
            & "$env:SystemRoot\System32\taskkill.exe" /T /F /PID $process.Id
            throw "$Command timed out."
        }
        $stdout = Get-Content -LiteralPath $output -Raw -Encoding UTF8
        if ($process.ExitCode -ne 0) {
            throw "$Command exited with code $($process.ExitCode). $stdout"
        }
        return $stdout
    } finally {
        $process.Dispose()
    }
}

New-Item -ItemType Directory -Path $scratch | Out-Null
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $root = Join-Path $scratch 'archive'
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $root)
    $entries = @(Get-ChildItem -LiteralPath $root -Force)
    if ($entries.Count -eq 1 -and $entries[0].PSIsContainer) {
        $root = $entries[0].FullName
    }
    $env:Path = "$env:SystemRoot\System32;$env:SystemRoot"
    $env:NODE_PATH = $null
    $env:LOCALAPPDATA = Join-Path $scratch 'Local AppData'
    $node = Join-Path $root 'node.exe'
    foreach ($file in 'node.exe', 'LICENSE.node', 'START-HERE.txt', 'ibro.cmd', 'demo.cmd', 'src\mcp.mjs', 'node_modules\playwright-core\package.json',
        'scripts\native.ps1', 'extension\session.mjs', 'src\native.mjs', 'src\research.mjs') {
        if (-not (Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) {
            throw "Missing archive file $file"
        }
    }

    $help = Invoke-Launcher 'ibro.cmd --help' | ConvertFrom-Json
    if (-not $help.ok -or $help.data.usage -notmatch '^ibro ') {
        throw 'Unexpected ibro.cmd --help response.'
    }
    Write-Host 'Passed ibro.cmd --help'

    $demo = Invoke-Launcher 'demo.cmd'
    $reports = @(Get-ChildItem -LiteralPath $env:LOCALAPPDATA -Recurse -File -Filter '*.html')
    if ($reports.Count -ne 1 -or ($demo -split '\r?\n') -notcontains $reports[0].FullName) {
        throw "demo.cmd did not print the path of its HTML report. $demo"
    }
    $html = Get-Content -LiteralPath $reports[0].FullName -Raw -Encoding UTF8
    if ($html -notmatch '<!doctype html>' -or $html -notmatch 'Sample seller A' -or $html -notmatch 'Sample seller B') {
        throw 'The HTML report is missing demo offers.'
    }
    Write-Host 'Passed demo.cmd and HTML report'

    Push-Location -LiteralPath $root
    try {
        @'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { chromium } from 'playwright-core'

assert.equal(process.arch, 'x64')
const client = new Client({ name: 'ibro-win-smoke', version: '1' })
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['src/mcp.mjs'], env: process.env
  }), { timeout: 15000 })
  const { tools } = await client.listTools({}, { timeout: 15000 })
  assert.ok(tools.some(tool => tool.name === 'ibro_shortlist'))
  assert.ok(tools.some(tool => tool.name === 'ibro_captures'))
  assert.ok(tools.some(tool => tool.name === 'ibro_research'))
  console.log('Passed MCP tools/list')
} finally {
  await client.close()
}

const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true })
try {
  const page = await browser.newPage({ offline: true })
  await page.setContent('<title>ibro</title>')
  assert.equal(await page.title(), 'ibro')
} finally {
  await browser.close()
}
console.log('Passed offline Edge launch and close')
'@ | & $node --input-type=module -
        if ($LASTEXITCODE -ne 0) {
            throw 'Bundled Node.js smoke test failed.'
        }
    } finally {
        Pop-Location
    }
} finally {
    $env:Path = $originalPath
    $env:LOCALAPPDATA = $originalAppData
    $env:NODE_PATH = $originalNodePath
    if ((Split-Path ([IO.Path]::GetFullPath($scratch))) -ne [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath())) { throw 'Unexpected test location.' }
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
