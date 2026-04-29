[CmdletBinding()]
param(
    [int]$WorkerPid = 0,
    [string]$WorkerEndpoint,
    [string]$WorkerId
)

$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$hostRoot = (Get-Item -LiteralPath (Join-Path $scriptRoot "..")).FullName
$runtimeRoot = Join-Path $hostRoot ".runtime"
$metadataPath = Join-Path $runtimeRoot "network-host-instance.json"

$metadata = $null
if (Test-Path -LiteralPath $metadataPath) {
    try {
        $metadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
    }
    catch {
        $metadata = $null
    }
}

if ($WorkerPid -le 0 -and $null -ne $metadata -and $metadata.pid) {
    $WorkerPid = [int]$metadata.pid
}
if ([string]::IsNullOrWhiteSpace($WorkerEndpoint) -and $null -ne $metadata -and $metadata.endpoint) {
    $WorkerEndpoint = [string]$metadata.endpoint
}
if ([string]::IsNullOrWhiteSpace($WorkerId) -and $null -ne $metadata -and $metadata.workerId) {
    $WorkerId = [string]$metadata.workerId
}

if ($WorkerPid -gt 0) {
    try {
        Stop-Process -Id $WorkerPid -Force -ErrorAction SilentlyContinue
    }
    catch {
    }
}

if (Test-Path -LiteralPath $metadataPath) {
    Remove-Item -LiteralPath $metadataPath -Force -ErrorAction SilentlyContinue
}

if ($WorkerPid -gt 0) {
    Write-Output "NETWORK_WORKER_PID=$WorkerPid"
}
if (-not [string]::IsNullOrWhiteSpace($WorkerEndpoint)) {
    Write-Output "NETWORK_WORKER_ENDPOINT=$WorkerEndpoint"
}
if (-not [string]::IsNullOrWhiteSpace($WorkerId)) {
    Write-Output "NETWORK_WORKER_ID=$WorkerId"
}
Write-Output "NETWORK_WORKER_STOPPED=1"
