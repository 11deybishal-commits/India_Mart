$ErrorActionPreference = "Stop"

$Name = "quote-chaos"
$ZipPath = Join-Path (Split-Path -Parent $PSScriptRoot) "..\$Name.zip"
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }

$Root = Split-Path -Parent $PSScriptRoot
$TempDir = Join-Path $env:TEMP "qc-preflight-$PID"
if (Test-Path $TempDir) { Remove-Item $TempDir -Recurse -Force }
New-Item -ItemType Directory -Path $TempDir | Out-Null

$ExcludeDirs = @("node_modules", ".eve", ".output", ".git", ".qc-data")
Get-ChildItem -Path $Root -Force | Where-Object {
  $ExcludeDirs -notcontains $_.Name -and
  $_.Name -notlike ".env*" -and
  $_.Name -notlike "*.log"
} | Copy-Item -Destination $TempDir -Recurse -Force

# Keep .env.example explicitly
if (Test-Path (Join-Path $Root ".env.example")) {
  Copy-Item (Join-Path $Root ".env.example") (Join-Path $TempDir ".env.example") -Force
}

Compress-Archive -Path "$TempDir\*" -DestinationPath $ZipPath -Force
Remove-Item $TempDir -Recurse -Force

Write-Host "Created clean archive: $ZipPath"
