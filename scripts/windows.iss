[Setup]
#ifdef Smoke
AppId=GRAN.Language.Smoke
#define EnvKey "Software\GRANSetupSmoke"
#else
AppId=GRAN.Language
#define EnvKey "Environment"
#endif
AppName=GRAN Language
AppVersion=1.0.0-testing.0
AppPublisher=Anubhav N Mishra
AppPublisherURL=https://gran.amvelt.com
AppSupportURL=https://github.com/anubhav-n-mishra/GRAN/issues
DefaultDirName={localappdata}\Programs\GRAN Language
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=no
WizardStyle=modern
SetupIconFile=gran.ico
UninstallDisplayIcon={app}\gran.ico
OutputBaseFilename=GRAN-Setup-windows-{#CPU}
ChangesEnvironment=yes
Compression=lzma2
SolidCompression=yes
#if CPU == "arm64"
ArchitecturesAllowed=arm64
#else
ArchitecturesAllowed=x64os
#endif

[Files]
Source: "{#Kit}\*"; DestDir: "{app}\bin"; Flags: recursesubdirs ignoreversion
Source: "gran.ico"; DestDir: "{app}"; Flags: ignoreversion

[Code]
function UpdatePath(Installing: Boolean): Boolean;
var
  OldPath, NewPath, Bin: String;
  P: Integer;
begin
  Result := False;
  Bin := ExpandConstant('{app}\bin');
  OldPath := '';
  if RegValueExists(HKCU, '{#EnvKey}', 'Path') and
     not RegQueryStringValue(HKCU, '{#EnvKey}', 'Path', OldPath) then Exit;
  NewPath := ';' + OldPath + ';';
  P := Pos(';' + Lowercase(Bin) + ';', Lowercase(NewPath));
  if Installing then begin
    if P = 0 then begin
      NewPath := Bin;
      if OldPath <> '' then NewPath := Bin + ';' + OldPath;
    end else begin
      Result := True;
      Exit;
    end;
  end else begin
    if (P = 0) or not FileExists(ExpandConstant('{app}\path-owned')) then begin
      Result := True;
      Exit;
    end;
    Delete(NewPath, P, Length(Bin) + 1);
    NewPath := Copy(NewPath, 2, Length(NewPath) - 2);
  end;
  if Installing then
    if not SaveStringToFile(ExpandConstant('{app}\path-owned'), '1', False) then Exit;
  Result := RegWriteExpandStringValue(HKCU, '{#EnvKey}', 'Path', NewPath);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Dir: String;
begin
  Dir := ExpandConstant('{app}');
  Result := '';
  if (Pos(';', Dir) > 0) or (Pos('%', Dir) > 0) then
    Result := 'Choose a directory without semicolons or percent signs.';
  if FileExists(Dir + '\bin\gran.exe') and not FileExists(Dir + '\unins000.exe') then
    Result := 'Choose a separate directory for GRAN Language.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    if not UpdatePath(True) then
      RaiseException('Could not update the user PATH.');
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    if not UpdatePath(False) then
      SuppressibleMsgBox('Remove the GRAN Language bin directory from your user PATH manually.', mbError, MB_OK, IDOK);
end;

[UninstallDelete]
Type: files; Name: "{app}\path-owned"

[Messages]
FinishedLabel=GRAN is installed. Open a new terminal and run gran --version to verify the installation.
