[CmdletBinding()]
param(
    [string]$HostEndpoint = "http://127.0.0.1:49820",
    [string]$BrokerEndpoint,
    [string]$RuntimeRepoPath,
    [string]$LaunchConfigPath,
    [string]$NodeExecutable = "node",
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

function Get-OpenReverseHealthProcessId {
    param(
        [object]$Health
    )

    if ($null -eq $Health) {
        return $null
    }

    if ($null -ne $Health.process_id) {
        return $Health.process_id
    }

    return $Health.processId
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

function Read-OpenReverseLaunchConfig {
    param(
        [string]$ConfigPath
    )

    if ([string]::IsNullOrWhiteSpace($ConfigPath)) {
        return $null
    }

    if (-not (Test-Path -LiteralPath $ConfigPath)) {
        return $null
    }

    try {
        $config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
        Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue
        return $config
    }
    catch {
        return $null
    }
}

function Test-OpenReverseValueMatches {
    param(
        $Actual,
        $Expected
    )

    $actualText = if ($null -eq $Actual) { "" } else { [string]$Actual }
    $expectedText = if ($null -eq $Expected) { "" } else { [string]$Expected }
    return $actualText -eq $expectedText
}

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$hostRoot = (Get-Item -LiteralPath (Join-Path $scriptRoot "..")).FullName
$runtimeRoot = Join-Path $hostRoot ".runtime"
$logsRoot = Join-Path $runtimeRoot "logs"
$metadataPath = Join-Path $runtimeRoot "cua-host-instance.json"
$logPath = Join-Path $logsRoot "openreverse-cua-host.log"
$stderrLogPath = Join-Path $logsRoot "openreverse-cua-host.stderr.log"
$cliPath = Join-Path $hostRoot "src/openreverse-cua-host-cli.mjs"
$launchConfig = Read-OpenReverseLaunchConfig -ConfigPath $LaunchConfigPath
$desiredAiBaseUrl = if ($null -ne $launchConfig.aiBaseUrl) { [string]$launchConfig.aiBaseUrl } else { $env:OPENREVERSE_CUA_AI_BASE_URL }
$desiredAiApiKey = if ($null -ne $launchConfig.aiApiKey) { [string]$launchConfig.aiApiKey } else { $env:OPENREVERSE_CUA_AI_API_KEY }
$desiredAiConfigFingerprint = if ($null -ne $launchConfig.aiConfigFingerprint) { [string]$launchConfig.aiConfigFingerprint } else { $env:OPENREVERSE_CUA_AI_CONFIG_FINGERPRINT }

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
New-Item -ItemType Directory -Force -Path $logsRoot | Out-Null

$metadata = Read-OpenReverseMetadata -MetadataPath $metadataPath
if (
    $null -ne $metadata `
    -and (Test-OpenReverseValueMatches $metadata.endpoint $HostEndpoint) `
    -and (Test-OpenReverseValueMatches $metadata.runtimeRepoPath $RuntimeRepoPath) `
    -and (Test-OpenReverseValueMatches $metadata.brokerEndpoint $BrokerEndpoint) `
    -and (Test-OpenReverseValueMatches $metadata.aiBaseUrl $desiredAiBaseUrl) `
    -and (Test-OpenReverseValueMatches $metadata.aiConfigFingerprint $desiredAiConfigFingerprint)
) {
    $existingHealth = Get-OpenReverseHealth -Endpoint $metadata.endpoint
    $existingProcessId = Get-OpenReverseHealthProcessId -Health $existingHealth
    if ($null -ne $existingProcessId) {
        Write-Output "CUA_HOST_PID=$existingProcessId"
        Write-Output "CUA_HOST_ENDPOINT=$($metadata.endpoint)"
        Write-Output "CUA_HOST_HANDLE_ID=$($metadata.hostHandleId)"
        Write-Output "CUA_HOST_EXE_PATH=$NodeExecutable"
        if ($metadata.token) {
            Write-Output "CUA_HOST_AUTH_TOKEN=$($metadata.token)"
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

if (-not (Test-Path -LiteralPath $cliPath)) {
    throw "OpenReverse CUA host CLI not found at $cliPath"
}

$hostHandleId = "cua-host-$([guid]::NewGuid().ToString('N'))"
$hostToken = [guid]::NewGuid().ToString('N')
$endpointUri = [Uri]$HostEndpoint
$argumentList = @(
    $cliPath,
    "--host", $endpointUri.Host,
    "--port", [string]$endpointUri.Port,
    "--token", $hostToken,
    "--host-handle-id", $hostHandleId,
    "--engine-kind", "windows-cua-lab"
)

if (-not [string]::IsNullOrWhiteSpace($RuntimeRepoPath)) {
    $argumentList += @("--runtime-repo-path", $RuntimeRepoPath)
}
if (-not [string]::IsNullOrWhiteSpace($BrokerEndpoint)) {
    $argumentList += @("--broker-endpoint", $BrokerEndpoint)
}

if (-not [string]::IsNullOrWhiteSpace($desiredAiBaseUrl)) {
    $env:OPENREVERSE_CUA_AI_BASE_URL = $desiredAiBaseUrl
}
if (-not [string]::IsNullOrWhiteSpace($desiredAiApiKey)) {
    $env:OPENREVERSE_CUA_AI_API_KEY = $desiredAiApiKey
}
if (-not [string]::IsNullOrWhiteSpace($desiredAiConfigFingerprint)) {
    $env:OPENREVERSE_CUA_AI_CONFIG_FINGERPRINT = $desiredAiConfigFingerprint
}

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
    $health = Get-OpenReverseHealth -Endpoint $HostEndpoint
    $healthProcessId = Get-OpenReverseHealthProcessId -Health $health
    if ($null -ne $healthProcessId) {
        break
    }
}

if ($null -eq $health -or $null -eq $healthProcessId) {
    try {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
    catch {
    }

    throw "OpenReverse CUA host did not become healthy at $HostEndpoint"
}

$metadataObject = [ordered]@{
    endpoint = $HostEndpoint
    pid = [int]$healthProcessId
    hostHandleId = $hostHandleId
    token = $hostToken
    runtimeRepoPath = $RuntimeRepoPath
    brokerEndpoint = $BrokerEndpoint
    aiBaseUrl = $desiredAiBaseUrl
    aiConfigured = (-not [string]::IsNullOrWhiteSpace($desiredAiBaseUrl)) -and (-not [string]::IsNullOrWhiteSpace($desiredAiConfigFingerprint))
    aiConfigFingerprint = $desiredAiConfigFingerprint
    logPath = $logPath
    stderrLogPath = $stderrLogPath
    startedAt = (Get-Date).ToUniversalTime().ToString("o")
    host = $endpointUri.Host
    port = $endpointUri.Port
}

$metadataObject | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $metadataPath -Encoding utf8

Write-Output "CUA_HOST_PID=$([int]$healthProcessId)"
Write-Output "CUA_HOST_ENDPOINT=$HostEndpoint"
Write-Output "CUA_HOST_HANDLE_ID=$hostHandleId"
Write-Output "CUA_HOST_EXE_PATH=$NodeExecutable"
Write-Output "CUA_HOST_AUTH_TOKEN=$hostToken"
