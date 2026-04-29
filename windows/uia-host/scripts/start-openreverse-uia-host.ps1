[CmdletBinding()]
param(
    [string]$BrokerEndpoint = "http://127.0.0.1:59123",
    [string]$Configuration = "Debug",
    [string]$Framework = "net8.0-windows",
    [int]$PollIntervalMs = 250,
    [int]$MaxAttempts = 40
)

$ErrorActionPreference = "Stop"

function Get-OpenReverseHealth {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Endpoint
    )

    try {
        return Invoke-RestMethod -Uri "$Endpoint/health" -Method Get -TimeoutSec 2
    }
    catch {
        return $null
    }
}

function Read-OpenReverseMetadata {
    param(
        [Parameter(Mandatory = $true)]
        [string]$MetadataPath
    )

    if (-not (Test-Path -LiteralPath $MetadataPath)) {
        return $null
    }

    try {
        return Get-Content -LiteralPath $MetadataPath -Raw | ConvertFrom-Json
    }
    catch {
        return $null
    }
}

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$hostRoot = (Get-Item -LiteralPath (Join-Path $scriptRoot "..")).FullName
$runtimeRoot = Join-Path $hostRoot ".runtime"
$metadataPath = Join-Path $runtimeRoot "uia-host-instance.json"
$projectPath = Join-Path $hostRoot "src/OpenReverse.UiaHost/OpenReverse.UiaHost.csproj"

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null

$metadata = Read-OpenReverseMetadata -MetadataPath $metadataPath
if ($null -ne $metadata -and $metadata.endpoint -eq $BrokerEndpoint) {
    $existingHealth = Get-OpenReverseHealth -Endpoint $metadata.endpoint
    if ($null -ne $existingHealth -and $existingHealth.processId) {
        Write-Output "BROKER_PID=$($existingHealth.processId)"
        Write-Output "BROKER_ENDPOINT=$($metadata.endpoint)"
        if ($metadata.exePath) {
            Write-Output "BROKER_EXE_PATH=$($metadata.exePath)"
        }
        exit 0
    }

    if ($metadata.pid) {
        try {
            Stop-Process -Id ([int]$metadata.pid) -Force -ErrorAction SilentlyContinue
        }
        catch {
        }
    }
}

& dotnet build $projectPath -c $Configuration -f $Framework | Out-Host
if ($LASTEXITCODE -ne 0) {
    throw "dotnet build failed for $projectPath"
}

$exePath = Join-Path $hostRoot "src/OpenReverse.UiaHost/bin/$Configuration/$Framework/OpenReverse.UiaHost.exe"
if (-not (Test-Path -LiteralPath $exePath)) {
    throw "Built UIA host executable not found at $exePath"
}

$endpointUri = [Uri]$BrokerEndpoint
$argumentList = @(
    "--host", $endpointUri.Host,
    "--port", [string]$endpointUri.Port
)

$process = Start-Process -FilePath $exePath -ArgumentList $argumentList -WorkingDirectory (Split-Path -Parent $exePath) -PassThru -WindowStyle Hidden

$health = $null
for ($attempt = 0; $attempt -lt $MaxAttempts; $attempt += 1) {
    Start-Sleep -Milliseconds $PollIntervalMs
    $health = Get-OpenReverseHealth -Endpoint $BrokerEndpoint
    if ($null -ne $health -and $health.processId) {
        break
    }
}

if ($null -eq $health -or -not $health.processId) {
    try {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
    catch {
    }

    throw "OpenReverse UIA host did not become healthy at $BrokerEndpoint"
}

$metadataObject = [ordered]@{
    endpoint = $BrokerEndpoint
    pid = [int]$health.processId
    exePath = $exePath
    startedAt = (Get-Date).ToUniversalTime().ToString("o")
    host = $endpointUri.Host
    port = $endpointUri.Port
}

$metadataObject | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $metadataPath -Encoding utf8

Write-Output "BROKER_PID=$([int]$health.processId)"
Write-Output "BROKER_ENDPOINT=$BrokerEndpoint"
Write-Output "BROKER_EXE_PATH=$exePath"
