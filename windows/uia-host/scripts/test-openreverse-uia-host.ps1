[CmdletBinding()]
param(
    [string]$BrokerEndpoint = "http://127.0.0.1:59123"
)

$ErrorActionPreference = "Stop"

function Get-MetadataValue {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$Lines,
        [Parameter(Mandatory = $true)]
        [string]$Key
    )

    foreach ($line in $Lines) {
        if ($line -like "$Key=*") {
            return $line.Substring($Key.Length + 1)
        }
    }

    return $null
}

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$startScript = Join-Path $scriptRoot "start-openreverse-uia-host.ps1"
$stopScript = Join-Path $scriptRoot "stop-openreverse-uia-host.ps1"

$startLines = @()
$brokerProcessId = 0
$endpoint = $BrokerEndpoint

try {
    $startLines = & $startScript -BrokerEndpoint $BrokerEndpoint
    $pidValue = Get-MetadataValue -Lines $startLines -Key "BROKER_PID"
    $endpointValue = Get-MetadataValue -Lines $startLines -Key "BROKER_ENDPOINT"

    if ($pidValue) {
        $brokerProcessId = [int]$pidValue
    }
    if ($endpointValue) {
        $endpoint = $endpointValue
    }

    $health = Invoke-RestMethod -Uri "$endpoint/health" -Method Get -TimeoutSec 2
    Write-Output "BROKER_ENDPOINT=$endpoint"
    Write-Output "BROKER_PID=$brokerProcessId"
    Write-Output "HEALTH_PROCESS_ID=$($health.processId)"
}
finally {
    & $stopScript -BrokerPid $brokerProcessId -BrokerEndpoint $endpoint | Out-Host
}
