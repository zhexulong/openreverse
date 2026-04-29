[CmdletBinding()]
param(
    [string]$WorkerEndpoint = "",
    [string]$WorkerId,
    [string]$WorkerToken,
    [string]$MitmdumpExecutable = "mitmdump",
    [string]$NodeExecutable = "node",
    [int]$PollIntervalMs = 250,
    [int]$MaxAttempts = 40
)

$ErrorActionPreference = "Stop"

$machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$pathParts = @()
if (-not [string]::IsNullOrWhiteSpace($machinePath)) {
    $pathParts += $machinePath
}
if (-not [string]::IsNullOrWhiteSpace($userPath)) {
    $pathParts += $userPath
}
if ($pathParts.Count -gt 0) {
    $env:Path = ($pathParts -join ";")
}

function Get-OpenReverseHealth {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Endpoint,

        [string]$Token
    )

    try {
        $headers = @{}
        if (-not [string]::IsNullOrWhiteSpace($Token)) {
            $headers["x-openreverse-worker-token"] = $Token
        }

        return Invoke-RestMethod -Uri "$Endpoint/health" -Method Get -TimeoutSec 2 -Headers $headers
    }
    catch {
        return $null
    }
}

function Get-FreeTcpPort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    return $port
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

function Format-OpenReverseArgument {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Value
    )

    return '"' + ($Value -replace '"', '\"') + '"'
}

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$hostRoot = (Get-Item -LiteralPath (Join-Path $scriptRoot "..")).FullName
$runtimeRoot = Join-Path $hostRoot ".runtime"
$logsRoot = Join-Path $runtimeRoot "logs"
$artifactsRoot = Join-Path $runtimeRoot "artifacts"
$metadataPath = Join-Path $runtimeRoot "network-host-instance.json"
$logPath = Join-Path $logsRoot "openreverse-network-worker.log"
$stderrLogPath = Join-Path $logsRoot "openreverse-network-worker.stderr.log"
$cliPath = Join-Path $hostRoot "src/openreverse-network-worker-cli.mjs"

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
New-Item -ItemType Directory -Force -Path $logsRoot | Out-Null
New-Item -ItemType Directory -Force -Path $artifactsRoot | Out-Null

$metadata = Read-OpenReverseMetadata -MetadataPath $metadataPath
if ($null -ne $metadata) {
    if ([string]::IsNullOrWhiteSpace($WorkerEndpoint) -and $metadata.endpoint) {
        $WorkerEndpoint = [string]$metadata.endpoint
    }
    if ([string]::IsNullOrWhiteSpace($WorkerId) -and $metadata.workerId) {
        $WorkerId = [string]$metadata.workerId
    }
    if ([string]::IsNullOrWhiteSpace($WorkerToken) -and $metadata.token) {
        $WorkerToken = [string]$metadata.token
    }
}

if ([string]::IsNullOrWhiteSpace($WorkerId)) {
    $WorkerId = "network-worker-$([guid]::NewGuid().ToString('N'))"
}
if ([string]::IsNullOrWhiteSpace($WorkerToken)) {
    $WorkerToken = [guid]::NewGuid().ToString('N')
}
if ([string]::IsNullOrWhiteSpace($WorkerEndpoint)) {
    $WorkerEndpoint = "http://127.0.0.1:$((Get-FreeTcpPort))"
}

$existingHealth = $null
if ($null -ne $metadata -and $metadata.endpoint -eq $WorkerEndpoint) {
    $existingHealth = Get-OpenReverseHealth -Endpoint $metadata.endpoint -Token $WorkerToken
}

if ($null -ne $existingHealth -and $existingHealth.processId -and $existingHealth.workerId) {
    Write-Output "NETWORK_WORKER_PID=$([int]$existingHealth.processId)"
    Write-Output "NETWORK_WORKER_ENDPOINT=$WorkerEndpoint"
    Write-Output "NETWORK_WORKER_ID=$([string]$existingHealth.workerId)"
    Write-Output "NETWORK_WORKER_LOG_PATH=$logPath"
    Write-Output "NETWORK_WORKER_TOKEN=$WorkerToken"
    exit 0
}

if ($null -ne $metadata -and $metadata.pid) {
    try {
        Stop-Process -Id ([int]$metadata.pid) -Force -ErrorAction SilentlyContinue
    }
    catch {
    }
}

if (-not (Test-Path -LiteralPath $cliPath)) {
    throw "OpenReverse network worker CLI not found at $cliPath"
}

$endpointUri = [Uri]$WorkerEndpoint
$quotedCliPath = Format-OpenReverseArgument -Value $cliPath
$quotedArtifactsRoot = Format-OpenReverseArgument -Value $artifactsRoot
$quotedMitmdumpExecutable = Format-OpenReverseArgument -Value $MitmdumpExecutable
$argumentList = @(
    $quotedCliPath,
    "--host", $endpointUri.Host,
    "--port", [string]$endpointUri.Port,
    "--worker-id", $WorkerId,
    "--token", $WorkerToken,
    "--artifacts-root", $quotedArtifactsRoot,
    "--mitmdump-executable", $quotedMitmdumpExecutable
)

$process = Start-Process -FilePath $NodeExecutable `
    -ArgumentList $argumentList `
    -WorkingDirectory $hostRoot `
    -PassThru `
    -WindowStyle Hidden `
    -RedirectStandardOutput $logPath `
    -RedirectStandardError $stderrLogPath

$health = $null
for ($attempt = 0; $attempt -lt $MaxAttempts; $attempt += 1) {
    Start-Sleep -Milliseconds $PollIntervalMs
    $health = Get-OpenReverseHealth -Endpoint $WorkerEndpoint -Token $WorkerToken
    if ($null -ne $health -and $health.processId -and $health.workerId) {
        break
    }
}

if ($null -eq $health -or -not $health.processId -or -not $health.workerId) {
    try {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
    catch {
    }

    throw "OpenReverse network host did not become healthy at $WorkerEndpoint"
}

$metadataObject = [ordered]@{
    endpoint = $WorkerEndpoint
    pid = [int]$health.processId
    workerId = [string]$health.workerId
    token = $WorkerToken
    logPath = $logPath
    stderrLogPath = $stderrLogPath
    artifactsRoot = $artifactsRoot
    startedAt = (Get-Date).ToUniversalTime().ToString("o")
    host = $endpointUri.Host
    port = $endpointUri.Port
}

$metadataObject | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $metadataPath -Encoding utf8

Write-Output "NETWORK_WORKER_PID=$([int]$health.processId)"
Write-Output "NETWORK_WORKER_ENDPOINT=$WorkerEndpoint"
Write-Output "NETWORK_WORKER_ID=$([string]$health.workerId)"
Write-Output "NETWORK_WORKER_LOG_PATH=$logPath"
Write-Output "NETWORK_WORKER_TOKEN=$WorkerToken"
