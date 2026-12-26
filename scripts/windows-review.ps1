# Inspect Defender telemetry only. Never access the sample or modify protection.
# Only event metadata for this incident and reviewed source digests are exported.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$threatId = 2147731250
$sample = '2d07bb9c2782ef517c7552f5815b0a6313c68bdc36d08716be903235f340a5ba'
$source = Join-Path $PSScriptRoot '../examples/core_trace.gran'
$state = Get-MpComputerStatus
$inventory = @(Get-MpThreat | Where-Object { $_.ThreatID -eq $threatId } |
    Select-Object ThreatName, IsActive, DidThreatExecute)
$filter = @{LogName='Microsoft-Windows-Windows Defender/Operational'; Id=1015,1116,1117,1118,1119}
$events = @(Get-WinEvent -FilterHashtable $filter -MaxEvents 1000 | ForEach-Object {
    $record = $_
    $xml = [xml]$record.ToXml()
    $matched = $false
    $hash = $null
    foreach ($field in $xml.Event.EventData.Data) {
        $value = $field.InnerText
        if ($value -eq "$threatId") { $matched = $true }
        if ($field.GetAttribute('Name') -eq 'TargetFileHash' -and $value -match '(?i)[0-9a-f]{64}') {
            $hash = $Matches[0].ToLowerInvariant()
        }
    }
    if ($matched -or $hash -eq $sample) {
        [pscustomobject]@{
            Record = $record.RecordId
            Event = $record.Id
            UTC = $record.TimeCreated.ToUniversalTime().ToString('o')
            TargetSHA256 = $hash
        }
    }
})
$sourceBytes = [Text.Encoding]::UTF8.GetBytes(([IO.File]::ReadAllText($source) -replace "\r\n","`n"))
$sha = [Security.Cryptography.SHA256]::Create()
try { $digest = [BitConverter]::ToString($sha.ComputeHash($sourceBytes)).Replace('-','').ToLowerInvariant() }
finally { $sha.Dispose() }
[pscustomobject]@{
    CollectedUTC = [DateTime]::UtcNow.ToString('o')
    Engine = $state.AMEngineVersion
    Intelligence = $state.AntivirusSignatureVersion
    Antivirus = $state.AntivirusEnabled
    RealTime = $state.RealTimeProtectionEnabled
    ThreatID = $threatId
    Inventory = $inventory
    Events = $events
    SourceSHA256_LF = $digest
    HashRecordFound = @($events | Where-Object { $_.TargetSHA256 -eq $sample }).Count -gt 0
    ReleaseStatus = 'Hold pending independent review and a vendor decision'
} | ConvertTo-Json -Depth 4
