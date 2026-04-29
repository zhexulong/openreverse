import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

function escapePowerShellLiteral(value) {
  return value.replaceAll("'", "''")
}

export function createNetworkEvidenceProvider(options = {}) {
  const sampleCount = options.sampleCount ?? 3
  const sampleIntervalMs = options.sampleIntervalMs ?? 400
  const execFileImpl = options.execFileImpl ?? execFileAsync

  return {
    async capture(input) {
      const processName = input.targetWindow?.process_name
      if (!processName) return []

      const psScript = [
        '$ErrorActionPreference = "Stop"',
        `$ProcessName = '${escapePowerShellLiteral(processName)}'`,
        `$SampleCount = ${sampleCount}`,
        `$SampleIntervalMs = ${sampleIntervalMs}`,
        `$SessionId = '${escapePowerShellLiteral(input.sessionId)}'`,
        '$processBase = [System.IO.Path]::GetFileNameWithoutExtension($ProcessName)',
        '$events = @()',
        'for ($i = 0; $i -lt $SampleCount; $i++) {',
        '  $matching = Get-Process -Name $processBase -ErrorAction SilentlyContinue',
        '  if ($matching) {',
        '    $pids = $matching | Select-Object -ExpandProperty Id',
        '    foreach ($processId in $pids) {',
        '      $connections = Get-NetTCPConnection -OwningProcess $processId -ErrorAction SilentlyContinue',
        '      foreach ($conn in $connections) {',
        '        if ($conn.RemotePort -le 0 -or $conn.RemoteAddress -eq "0.0.0.0") { continue }',
        '        $events += [pscustomobject]@{',
        '          event_id = "${SessionId}:tcp:${processId}:$($conn.RemoteAddress):$($conn.RemotePort):$($i)"',
        '          timestamp = (Get-Date).ToString("o")',
        '          process_name = $ProcessName',
        '          session_id = $SessionId',
        '          host = $conn.RemoteAddress',
        '          port = [int]$conn.RemotePort',
        '          protocol = if ($conn.RemotePort -eq 22) { "ssh" } elseif ($conn.RemotePort -eq 443) { "https" } else { "tcp" }',
        '          direction = "outbound"',
        '          summary = "TCP $($conn.State) connection observed for $ProcessName"',
        '        }',
        '      }',
        '    }',
        '  }',
        '  if ($i -lt ($SampleCount - 1)) { Start-Sleep -Milliseconds $SampleIntervalMs }',
        '}',
        '$events | ConvertTo-Json -Depth 5 -Compress',
      ].join('\n')

      try {
        const { stdout } = await execFileImpl('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', psScript], {
          maxBuffer: 10 * 1024 * 1024,
        })
        const normalized = stdout.trim()
        if (!normalized) return []
        const parsed = JSON.parse(normalized)
        return Array.isArray(parsed) ? parsed : [parsed]
      } catch {
        return []
      }
    },
  }
}
