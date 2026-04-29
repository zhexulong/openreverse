[CmdletBinding()]
param(
    [int]$HostPid = 0,
    [string]$HostEndpoint,
    [string]$HostHandleId
)

$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$hostRoot = (Get-Item -LiteralPath (Join-Path $scriptRoot "..")).FullName
$runtimeRoot = Join-Path $hostRoot ".runtime"
$metadataPath = Join-Path $runtimeRoot "cua-host-instance.json"

$metadata = $null
if (Test-Path -LiteralPath $metadataPath) {
    try {
        $metadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
    }
    catch {
        $metadata = $null
    }
}

if ($HostPid -le 0 -and $null -ne $metadata -and $metadata.pid) {
    $HostPid = [int]$metadata.pid
}
if ([string]::IsNullOrWhiteSpace($HostEndpoint) -and $null -ne $metadata -and $metadata.endpoint) {
    $HostEndpoint = [string]$metadata.endpoint
}
if ([string]::IsNullOrWhiteSpace($HostHandleId) -and $null -ne $metadata -and $metadata.hostHandleId) {
    $HostHandleId = [string]$metadata.hostHandleId
}

if ($HostPid -gt 0) {
    try {
        Stop-Process -Id $HostPid -Force -ErrorAction SilentlyContinue
    }
    catch {
    }
}

if (Test-Path -LiteralPath $metadataPath) {
    Remove-Item -LiteralPath $metadataPath -Force -ErrorAction SilentlyContinue
}

if ($HostPid -gt 0) {
    Write-Output "CUA_HOST_PID=$HostPid"
}
if (-not [string]::IsNullOrWhiteSpace($HostEndpoint)) {
    Write-Output "CUA_HOST_ENDPOINT=$HostEndpoint"
}
if (-not [string]::IsNullOrWhiteSpace($HostHandleId)) {
    Write-Output "CUA_HOST_HANDLE_ID=$HostHandleId"
}
Write-Output "CUA_HOST_STOPPED=1"
