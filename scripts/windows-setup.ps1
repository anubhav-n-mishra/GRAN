param([string]$Iscc='ISCC.exe')
$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot\.."
$out="$PWD\target\setup"
foreach($cpu in 'x64','arm64'){
    $folder="$out\windows-$cpu"
    if(Test-Path $folder){throw "Move the previous build aside first: $folder"}
    node scripts/native-kit.mjs "windows-$cpu" $folder
    if($LASTEXITCODE){throw "Kit build failed"}
    $options=@('/Qp',"/DCPU=$cpu","/DKit=$folder\GRAN-windows-$cpu\kit","/O$out")
    & $Iscc @options scripts/windows.iss
    if($LASTEXITCODE){throw "Setup build failed"}
    if($cpu -eq 'x64'){
        & $Iscc @options /DSmoke /FSmoke scripts/windows.iss
        if($LASTEXITCODE){throw "Test setup build failed"}
    }
}
Get-ChildItem "$out\GRAN-Setup-windows-*.exe" | ForEach-Object {
    "$((Get-FileHash $_).Hash.ToLower())  $($_.Name)"
} | Set-Content "$out\SHA256SUMS" -Encoding ascii
