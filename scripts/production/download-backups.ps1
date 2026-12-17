[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Server,
    [Parameter(Mandatory)][string]$BackupRoot,
    [Parameter(Mandatory)][string]$PrivateKeyPath,
    [ValidateRange(1, 65535)][int]$Port = 22,
    [ValidateRange(0, 60)][int]$RetryDelaySeconds = 3,
    [string]$ScpCommand = (Join-Path $env:SystemRoot 'System32\OpenSSH\scp.exe')
)

$ErrorActionPreference = 'Stop'
$dayPattern = 'daily-([0-9]{4}-[0-9]{2}-[0-9]{2})\.zip'
$utcToday = [DateTime]::UtcNow.Date
$lock = $null
$incoming = $null
$logPath = $null
$exitCode = 0

function Get-DailyDate([string]$Name) {
    if ($Name -cnotmatch "\A$dayPattern\z") { return $null }
    $day = [DateTime]::MinValue
    if ([DateTime]::TryParseExact($Matches[1], 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::None, [ref]$day)) { return $day }
    return $null
}

function Get-DirectoryPath([string]$Path) {
    $directory = [IO.Directory]::CreateDirectory($Path)
    if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Backup directory is a reparse point: $Path"
    }
    return $directory.FullName
}

function Write-BackupLog([string]$Message) {
    $timestamp = [DateTimeOffset]::Now.ToString('yyyy-MM-dd HH:mm:ss zzz', [Globalization.CultureInfo]::InvariantCulture)
    $line = "$timestamp $Message"
    Write-Host $line
    if (-not $logPath) { return }
    if ([IO.File]::Exists($logPath) -and (Get-Item -LiteralPath $logPath).Length -ge 1MB) {
        for ($index = 4; $index -ge 1; $index--) {
            $previous = if ($index -eq 1) { $logPath } else { "$logPath.$($index - 1)" }
            if ([IO.File]::Exists($previous)) {
                Move-Item -Force -LiteralPath $previous -Destination "$logPath.$index"
            }
        }
    }
    [IO.File]::AppendAllText($logPath, $line + [Environment]::NewLine)
}

function Receive-BackupFile([string]$Name, [string]$Destination) {
    $remotePath = 'ld-backup@{0}:/backups/{1}' -f $scpHost, $Name
    $settings = @('-s', '-q', '-B', '-F', 'none', '-P', "$Port", '-i', $PrivateKeyPath,
        '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3')
    $previousPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $details = & $ScpCommand @settings $remotePath $Destination 2>&1
        $status = $LASTEXITCODE
    }
    finally { $ErrorActionPreference = $previousPreference }
    if ($status -ne 0 -or -not [IO.File]::Exists($Destination)) {
        throw "SFTP transfer failed for $Name (exit $status). $($details -join ' ')"
    }
}

function Read-BackupManifest([string]$Path) {
    $manifestFile = Get-Item -LiteralPath $Path
    if ($manifestFile.Length -gt 1024) { throw 'SHA256SUMS exceeds the expected size.' }
    $lines = @(Get-Content -LiteralPath $Path -Encoding Ascii)
    if ($lines.Count -lt 1 -or $lines.Count -gt 7) { throw 'SHA256SUMS must list one to seven archives.' }
    $seen = @{}
    foreach ($line in $lines) {
        if ($line -cnotmatch "\A([a-fA-F0-9]{64}) [ *]($dayPattern)\z") { throw 'Invalid SHA256SUMS entry.' }
        $name = $Matches[2]
        $hash = $Matches[1]
        $day = Get-DailyDate $name
        if ($null -eq $day -or $day -gt $utcToday -or $seen.ContainsKey($name)) {
            throw "Unexpected archive date or duplicate SHA256SUMS entry: $name"
        }
        $seen[$name] = $true
        [pscustomobject]@{ Name = $name; Hash = $hash; Date = $day }
    }
}

function Verify-BackupSnapshot([string]$Directory) {
    $manifest = Join-Path $Directory 'SHA256SUMS'
    Receive-BackupFile 'SHA256SUMS' $manifest
    $records = @(Read-BackupManifest $manifest)
    foreach ($record in $records) {
        $destination = Join-Path $archives $record.Name
        $localFile = Get-Item -LiteralPath $destination -Force -ErrorAction SilentlyContinue
        if ($localFile) {
            if ($localFile.PSIsContainer -or ($localFile.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Unexpected local archive type: $($record.Name)"
            }
            if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -eq $record.Hash) {
                Write-BackupLog "Verified existing $($record.Name)"
                continue
            }
        }
        $staged = Join-Path $Directory $record.Name
        Write-BackupLog "Downloading $($record.Name)"
        Receive-BackupFile $record.Name $staged
        if ((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ne $record.Hash) {
            throw "SHA-256 mismatch for $($record.Name)"
        }
    }
    $confirmed = Join-Path $Directory 'SHA256SUMS.confirmed'
    Receive-BackupFile 'SHA256SUMS' $confirmed
    if ((Get-FileHash -LiteralPath $manifest).Hash -cne (Get-FileHash -LiteralPath $confirmed).Hash) {
        throw 'SHA256SUMS changed during download.'
    }
    return $records
}

try {
    $BackupRoot = Get-DirectoryPath $BackupRoot
    $archives = Get-DirectoryPath (Join-Path $BackupRoot 'archives')
    $logs = Get-DirectoryPath (Join-Path $BackupRoot 'logs')
    $lock = [IO.File]::Open((Join-Path $BackupRoot '.download.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    $logPath = Join-Path $logs 'backup.log'

    if ($Server.Contains(':')) {
        $ipv6 = $null
        if ($Server -cnotmatch '\A[0-9a-fA-F:]+\z' -or
            -not [Net.IPAddress]::TryParse($Server, [ref]$ipv6) -or
            $ipv6.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetworkV6) {
            throw 'Invalid IPv6 server address.'
        }
        $scpHost = "[$Server]"
    }
    else {
        if ($Server -cnotmatch '\A[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}\z') { throw 'Invalid SSH server name.' }
        $scpHost = $Server
    }
    $PrivateKeyPath = (Resolve-Path -LiteralPath $PrivateKeyPath).ProviderPath
    if (-not [IO.File]::Exists($PrivateKeyPath)) { throw 'The private key path must identify a regular file.' }
    $ScpCommand = (Get-Command -Name $ScpCommand -ErrorAction Stop).Source
    Write-BackupLog "Checking backups on $Server"

    foreach ($orphan in Get-ChildItem -LiteralPath $archives -Directory -Force) {
        if ($orphan.Name -cmatch '\A\.incoming-[a-f0-9]{32}\z' -and
            -not ($orphan.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $orphan.FullName -Recurse -Force
        }
    }
    $incoming = Get-DirectoryPath (Join-Path $archives ('.incoming-' + [guid]::NewGuid().ToString('N')))
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        $snapshot = Get-DirectoryPath (Join-Path $incoming "attempt-$attempt")
        try {
            $records = @(Verify-BackupSnapshot $snapshot)
            break
        }
        catch {
            Write-BackupLog "Attempt $attempt failed: $($_.Exception.Message)"
            if ($attempt -eq 3) { throw }
            Remove-Item -LiteralPath $snapshot -Recurse -Force
            Start-Sleep -Seconds $RetryDelaySeconds
        }
    }

    foreach ($record in $records) {
        $staged = Join-Path $snapshot $record.Name
        if ([IO.File]::Exists($staged)) {
            $destination = Join-Path $archives $record.Name
            if ([IO.File]::Exists($destination)) { [IO.File]::Replace($staged, $destination, [NullString]::Value) }
            else { [IO.File]::Move($staged, $destination) }
            Write-BackupLog "Saved verified $($record.Name)"
        }
    }

    if (-not ($records.Date -contains $utcToday)) {
        throw 'No verified daily backup for the current UTC date. Local rotation skipped.'
    }
    $oldest = $utcToday.AddDays(-29)
    foreach ($file in Get-ChildItem -LiteralPath $archives -File -Force) {
        $day = Get-DailyDate $file.Name
        if ($null -ne $day -and $day -lt $oldest -and -not ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $file.FullName
            Write-BackupLog "Rotated $($file.Name)"
        }
    }
    Write-BackupLog 'External backup completed.'
}
catch {
    $exitCode = 1
    Write-BackupLog "ERROR: $($_.Exception.Message)"
}
finally {
    try {
        if ($incoming) { Remove-Item -LiteralPath $incoming -Recurse -Force }
    }
    finally { if ($lock) { $lock.Dispose() } }
}
exit $exitCode
