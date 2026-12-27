param([ValidateSet('x64','arm64')][string]$HostedCPU)
$ErrorActionPreference='Stop'
$dir="$PWD\target\setup\smoke install"
$key="HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\GRAN.Language.Smoke_is1"
$envKey='HKCU:\Software\GRANSetupSmoke'
if((Test-Path $dir) -or (Test-Path $key) -or (Test-Path $envKey)){throw "Fixture already exists"}
$exe='target/setup/Smoke.exe'
if($HostedCPU){
 if($env:RUNNER_ENVIRONMENT -ne 'github-hosted'){throw 'Production test requires a disposable GitHub runner'}
 if([Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne $HostedCPU){throw 'Unexpected CPU'}
 $exe="target/setup/GRAN-Setup-windows-$HostedCPU.exe"
 $key=$key.Replace('.Smoke','')
 $envKey='HKCU:\Environment'
 if(Test-Path $key){throw 'Already installed'}
 $old=(Get-Item $envKey).GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
}else{
$old='%USERPROFILE%\old;C:\Tools'
New-Item $envKey | Out-Null
Set-ItemProperty $envKey Path $old
}
try {
 foreach($i in 1,2){
 $p=Start-Process -WindowStyle Hidden $exe -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',("/DIR=""$dir"""),"/LOG=$PWD\target\setup\smoke.log" -Wait -PassThru
 if($p.ExitCode){throw "Setup exit $($p.ExitCode)"}
 if((Get-Item $envKey).GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) -cne "$dir\bin;$old"){throw 'PATH mismatch'}
 (Get-ItemProperty $key).UninstallString
 & "$dir\bin\gran.exe" --version
 if($LASTEXITCODE){throw 'Compiler failed'}
 'fn main(){ print(42); }' | Set-Content target/setup/demo.gran -Encoding ascii
 $output=& "$dir\bin\gran.exe" run target/setup/demo.gran
 if($LASTEXITCODE -or $output -ne '42'){throw 'Native execution failed'}
 }
} finally {
 if(Test-Path "$dir\unins000.exe"){
 $uninstaller=(Get-ItemProperty $key).UninstallString.Trim('"')
 if($uninstaller -ne "$dir\unins000.exe"){throw 'Unexpected uninstaller'}
 $p=Start-Process -WindowStyle Hidden $uninstaller -ArgumentList '/VERYSILENT','/NORESTART' -Wait -PassThru
 if($p.ExitCode){throw 'Uninstall failed'}
 }
 if((Get-Item $envKey).GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) -cne $old){throw 'PATH restore failed'}
 if(!$HostedCPU){Remove-Item -LiteralPath $envKey}
}
if((Test-Path $key) -or (Test-Path "$dir\bin\gran.exe")){throw "Incomplete uninstall"}
'PASS'
