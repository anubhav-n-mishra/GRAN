# Install a verified native GRAN kit for the current user. No admin rights.
[CmdletBinding()]
param(
    [string]$Prefix = (Join-Path $env:LOCALAPPDATA 'Programs\GRAN'),
    [string]$Archive,
    [string]$Sha256,
    [switch]$Uninstall,
    # A plain-text PATH store for sandboxed installs. Never touches the registry.
    [string]$PathFile
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ([Environment]::OSVersion.Platform -ne 'Win32NT' -or $cpu -notin 'AMD64','ARM64') {
    throw 'This kit requires Windows x64 or ARM64.'
}
$platform = if ($cpu -eq 'ARM64') { 'windows-arm64' } else { 'windows-x64' }
$Prefix = [IO.Path]::GetFullPath($Prefix)
if ($Prefix -match '[;%\r\n]') { throw 'Choose a prefix without semicolons, percent signs or line breaks.' }
$active = Join-Path $Prefix 'current'
$bin = Join-Path $active 'kit'
$marker = Join-Path $active '.gran-install'
$encoding = [Text.UTF8Encoding]::new($false)
function Read-GranUserPath {
    if ($PathFile) {
        if ([IO.File]::Exists($PathFile)) { return [IO.File]::ReadAllText($PathFile) }
        return ''
    }
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    if (!$key) { return '' }
    try { return [string]$key.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) }
    finally { $key.Dispose() }
}
function Set-GranPath([bool]$enable) {
    $old = Read-GranUserPath
    $other = @($old -split ';' | Where-Object { $_ -ne $bin })
    if ($enable) { $other = @($bin) + $other }
    $new = ($other -join ';').TrimEnd(';')
    if ($new -cne $old) {
        if ($PathFile) { [IO.File]::WriteAllText($PathFile,$new,$encoding) }
        else {
            # Preserve existing %VARIABLE% references in the user's PATH.
            $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
            try { $key.SetValue('Path',$new,[Microsoft.Win32.RegistryValueKind]::ExpandString) }
            finally { $key.Dispose() }
            # Let Explorer pass the new value to future terminals without a reboot.
            try {
                if (!('GranPathNotification' -as [type])) {
                    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GranPathNotification {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg,
        UIntPtr wparam, string name, uint flags, uint wait, out UIntPtr result);
}
'@
                }
                $reply = [UIntPtr]::Zero
                [void][GranPathNotification]::SendMessageTimeout([IntPtr]65535,26,[UIntPtr]::Zero,'Environment',2,1000,[ref]$reply)
            } catch { Write-Warning 'Sign out and back in to refresh PATH.' }
        }
    }
    $processPath = @($env:Path -split ';' | Where-Object { $_ -ne $bin })
    if ($enable) { $processPath = @($bin) + $processPath }
    $env:Path = $processPath -join ';'
}
if (Test-Path -LiteralPath $active) {
    if (((Get-Item -LiteralPath $active -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        !(Test-Path -LiteralPath $marker -PathType Leaf) -or
        [IO.File]::ReadAllText($marker) -cnotmatch '^[0-9a-f]{64}$') {
        throw "Refusing to replace an unmanaged installation at $active"
    }
}
if ($Uninstall) {
    if (Test-Path -LiteralPath $marker) {
        Set-GranPath $false
        $saved = Join-Path $Prefix ("removed-" + [guid]::NewGuid())
        [IO.Directory]::Move($active,$saved)
        Write-Output "Removed GRAN from PATH. Files retained at $saved"
    }
    return
}
if ($Archive) {
    if ($Sha256 -notmatch '^[0-9a-f]{64}$') { throw 'Local archives require -Sha256 with a trusted SHA-256 digest.' }
    $Archive = (Resolve-Path -LiteralPath $Archive).ProviderPath
} else {
    if ($platform -ne 'windows-x64') { throw 'Use the matching offline installer with GRAN-windows-arm64.zip' }
    if ($Sha256) { throw '-Sha256 is only for a local -Archive.' }
    $Sha256 = 'e4785962136aea0bb66567ced73cb8134249df2c70f74d0e85466e472dd067a5'
}
$Sha256 = $Sha256.ToLowerInvariant()
$work = Join-Path $Prefix ("stage-" + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($work)
$previousHome = $env:GRAN_HOME
try {
    $env:GRAN_HOME = $null
    $zip = Join-Path $work 'gran.zip'
    if ($Archive) { [IO.File]::Copy($Archive,$zip) }
    else {
        $url = 'https://github.com/anubhav-n-mishra/GRAN/releases/download/v0.1.0-beta.1/GRAN-windows-x64.zip'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 120
    }
    $algorithm = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($zip)
    try { $actual = [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose(); $algorithm.Dispose() }
    if ($actual -ne $Sha256) { throw 'GRAN archive checksum mismatch.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$work)
    $stage = Join-Path $work "GRAN-$platform"
    if (!(Test-Path -LiteralPath $stage -PathType Container)) { throw "Expected GRAN-$platform in the archive" }
    $exe = Join-Path $stage 'kit\gran.exe'
    $banner = & $exe --version
    if ($LASTEXITCODE -or $banner -notlike 'GRAN self-hosted *') { throw 'Invalid compiler.' }
    if ($banner -like '*(native host)') {
        $compiler = if ($env:CC) { $env:CC } else { 'gcc' }
        if (!(Get-Command $compiler -CommandType Application -ErrorAction SilentlyContinue)) {
            throw 'Install a GNU-compatible C compiler for this Windows architecture and set CC.'
        }
    }
    $src = Join-Path $work 'probe.gran'
    $out = Join-Path $work 'probe.exe'
    [IO.File]::WriteAllText($src,'print(strings::upper("gran"));',$encoding)
    & $exe build $src -o $out
    if ($LASTEXITCODE) { throw 'Compiler smoke build failed.' }
    $result = & $out
    if ($LASTEXITCODE -or $result -cne 'GRAN') { throw 'Standalone app smoke test failed.' }
    [IO.File]::WriteAllText((Join-Path $stage '.gran-install'),$Sha256,$encoding)
    $backup = Join-Path $Prefix ("previous-" + [guid]::NewGuid())
    $old = Test-Path -LiteralPath $marker
    if ($old) { [IO.Directory]::Move($active,$backup) }
    try {
        [IO.Directory]::Move($stage,$active)
        try { Set-GranPath $true }
        catch { [IO.Directory]::Move($active,$stage); throw }
    } catch {
        if ($old) { [IO.Directory]::Move($backup,$active) }
        throw
    }
    Write-Output "Installed $banner at $bin"
    if ($old) { Write-Output "Previous kit retained at $backup" }
    if ($previousHome) { Write-Warning 'An existing GRAN_HOME overrides the installed runtime. Clear it before compiling.' }
    if (!$PathFile) { Write-Output 'Run gran --version here. Sign out and back in if another terminal still has the old PATH.' }
} finally {
    $env:GRAN_HOME = $previousHome
    Remove-Item -LiteralPath $work -Recurse -Force
}
