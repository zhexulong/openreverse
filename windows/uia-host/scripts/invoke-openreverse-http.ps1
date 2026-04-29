param(
    [Parameter(Mandatory = $true)]
    [string]$Method,

    [Parameter(Mandatory = $true)]
    [string]$Url,

    [string]$ContentType = 'application/json',

    [string]$BodyBase64 = '-'
)

$ErrorActionPreference = 'Stop'

$headers = @{}
if ($ContentType -and $ContentType -ne '-') {
    if ($ContentType -match 'charset=') {
        $headers['Content-Type'] = $ContentType
    }
    else {
        $headers['Content-Type'] = "$ContentType; charset=utf-8"
    }
}

$body = $null
$bodyBytes = $null
if ($BodyBase64 -and $BodyBase64 -ne '-') {
    $body = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($BodyBase64))
    $bodyBytes = [Text.Encoding]::UTF8.GetBytes($body)
}

if ($Method -eq 'GET') {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -Method GET -Headers $headers
}
else {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -Method $Method -Headers $headers -Body $bodyBytes
}

[Console]::Out.WriteLine($response.StatusCode)
[Console]::Out.Write($response.Content)
