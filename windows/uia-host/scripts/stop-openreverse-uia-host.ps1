[CmdletBinding()]
param(
    [int]$BrokerPid = 0,
    [string]$BrokerEndpoint
)

$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$hostRoot = (Get-Item -LiteralPath (Join-Path $scriptRoot "..")).FullName
$runtimeRoot = Join-Path $hostRoot ".runtime"
$metadataPath = Join-Path $runtimeRoot "uia-host-instance.json"

$metadata = $null
if (Test-Path -LiteralPath $metadataPath) {
    try {
        $metadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
    }
    catch {
        $metadata = $null
    }
}

if ($BrokerPid -le 0 -and $null -ne $metadata -and $metadata.pid) {
    $BrokerPid = [int]$metadata.pid
}

if ([string]::IsNullOrWhiteSpace($BrokerEndpoint) -and $null -ne $metadata -and $metadata.endpoint) {
    $BrokerEndpoint = [string]$metadata.endpoint
}

if ($BrokerPid -gt 0) {
    try {
        Stop-Process -Id $BrokerPid -Force -ErrorAction SilentlyContinue
    }
    catch {
    }
}

if (Test-Path -LiteralPath $metadataPath) {
    Remove-Item -LiteralPath $metadataPath -Force -ErrorAction SilentlyContinue
}

if ($BrokerPid -gt 0) {
    Write-Output "BROKER_PID=$BrokerPid"
}
if (-not [string]::IsNullOrWhiteSpace($BrokerEndpoint)) {
    Write-Output "BROKER_ENDPOINT=$BrokerEndpoint"
}
Write-Output "BROKER_STOPPED=1"
