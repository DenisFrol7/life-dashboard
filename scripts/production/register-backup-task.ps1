[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Server,
    [Parameter(Mandatory)][string]$BackupRoot,
    [Parameter(Mandatory)][string]$PrivateKeyPath,
    [string]$DownloadScript,
    [ValidateRange(1, 65535)][int]$Port = 22,
    [TimeSpan]$At = '08:00:00',
    [ValidateNotNullOrEmpty()][string]$TaskName = 'Life Dashboard Backup'
)

$ErrorActionPreference = 'Stop'
if ($At -lt [TimeSpan]::Zero -or $At -ge [TimeSpan]::FromDays(1)) {
    throw 'At must be a local time between 00:00 and 23:59.'
}
if ($Server -cnotmatch '\A[a-zA-Z0-9:][a-zA-Z0-9.:-]{0,252}\z') { throw 'Invalid SSH server address.' }
$BackupRoot = (Resolve-Path -LiteralPath $BackupRoot).ProviderPath
$PrivateKeyPath = (Resolve-Path -LiteralPath $PrivateKeyPath).ProviderPath
if (-not $DownloadScript) { $DownloadScript = Join-Path $BackupRoot 'download-backups.ps1' }
$DownloadScript = (Resolve-Path -LiteralPath $DownloadScript).ProviderPath

function Quote-TaskArgument([string]$Value) {
    if ($Value.Contains('"')) { throw 'A task path contains invalid quotes.' }
    return '"' + ($Value -replace '(\\+)$', '$1$1') + '"'
}

$arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File {0} -Server {1} -BackupRoot {2} -PrivateKeyPath {3} -Port {4}' -f
    (Quote-TaskArgument $DownloadScript), (Quote-TaskArgument $Server), (Quote-TaskArgument $BackupRoot),
    (Quote-TaskArgument $PrivateKeyPath), $Port
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $BackupRoot
$localStart = [DateTime]::Today.Add($At)
$trigger = New-ScheduledTaskTrigger -Daily -At $localStart
# A boundary without an offset follows Windows local time across time-zone changes.
$trigger.StartBoundary = $localStart.ToString("yyyy-MM-dd'T'HH:mm:ss", [Globalization.CultureInfo]::InvariantCulture)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartInterval (New-TimeSpan -Minutes 15) -RestartCount 3 `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force
