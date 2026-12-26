; Pemasang Windows (Inno Setup 6), dibuat dari paket siap pakai hasil scripts/make-package.ts:
;   ISCC.exe /DVersion=1.0.0 scripts\installer\wastra-video.iss   ->   dist\Wastra-Video-1.0.0-setup.exe
; Dipasang untuk satu akun, tanpa izin administrator. Proyek dan pengaturan pemakai berada di folder lain dan tidak pernah disentuh.
#ifndef Version
  #error Sebutkan versinya, misalnya /DVersion=1.0.0
#endif
; Folder paket boleh ditunjuk sendiri (/DPaket=...): jalur sumber di atas 260 huruf tidak bisa dibaca ISCC.
#ifndef Paket
  #define Paket "..\..\dist\paket\Wastra Video"
#endif

[Setup]
AppId={{6E0B5B52-7B0B-4C3E-9C55-2B0B7E0C3A60}
AppName=Wastra Video
AppVersion={#Version}
AppVerName=Wastra Video {#Version}
AppPublisher=Nyomantayo
AppPublisherURL=https://github.com/Nyomantayo/Wastra-Video
AppSupportURL=https://github.com/Nyomantayo/Wastra-Video/issues
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\Wastra Video
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableWelcomePage=yes
LicenseFile={#Paket}\app\{#Version}\LICENSE
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
Compression=lzma2/max
SolidCompression=yes
SetupIconFile={#Paket}\app\{#Version}\logo.ico
UninstallDisplayIcon={app}\logo.ico
WizardStyle=modern
CloseApplications=no
OutputDir=..\..\dist
OutputBaseFilename=Wastra-Video-{#Version}-setup

[Languages]
Name: "id"; MessagesFile: "Indonesian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Messages]
id.ConfirmUninstall=Hapus %1 dari komputer ini? FFmpeg dan fitur yang diunduh aplikasi ikut dihapus. Proyek, rekaman, dan hasil ekspormu tetap ada.
en.ConfirmUninstall=Remove %1 from this computer? FFmpeg and the features the app downloaded are removed too. Your projects, footage, and exports stay.

[CustomMessages]
id.Desktop=Buat ikon di Desktop
en.Desktop=Create a Desktop icon
id.Buka=Buka Wastra Video sekarang
en.Buka=Open Wastra Video now
id.Berjalan=Wastra Video masih berjalan. Tutup jendela hitamnya dulu, lalu coba lagi. Proyekmu sudah tersimpan.
en.Berjalan=Wastra Video is still running. Close its black window first, then try again. Your projects are already saved.
id.FolderIsi=Folder itu sudah berisi file lain. Pilih folder kosong, atau biarkan pilihan awalnya.
en.FolderIsi=That folder already contains other files. Choose an empty folder, or keep the suggested one.

[Tasks]
Name: "desktop"; Description: "{cm:Desktop}"

; Kode versi lama diganti utuh. FFmpeg dan fitur yang sudah diunduh ({app}\tools) dibiarkan supaya tidak perlu diunduh lagi.
[InstallDelete]
Type: filesandordirs; Name: "{app}\app"

[Files]
Source: "{#Paket}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Paket}\app\{#Version}\logo.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Wastra Video"; Filename: "{app}\Wastra Video.bat"; WorkingDir: "{app}"; IconFilename: "{app}\logo.ico"; Flags: runminimized
Name: "{autodesktop}\Wastra Video"; Filename: "{app}\Wastra Video.bat"; WorkingDir: "{app}"; IconFilename: "{app}\logo.ico"; Flags: runminimized; Tasks: desktop

[Run]
Filename: "{app}\Wastra Video.bat"; Description: "{cm:Buka}"; WorkingDir: "{app}"; Flags: postinstall shellexec nowait skipifsilent runminimized

[UninstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\tools"
; Pengolah gambar tanpa kartu grafis pindah ke sini bila nama folder aplikasinya memuat huruf di luar abjad Windows (server/lib/gpu.ts).
Type: filesandordirs; Name: "{localappdata}\Wastra Video\opencl-cpu"
Type: filesandordirs; Name: "{commonappdata}\Wastra Video\opencl-cpu"
Type: dirifempty; Name: "{commonappdata}\Wastra Video"

[Code]
{ Node.js milik folder ini yang masih hidup berarti aplikasinya sedang dipakai. }
function Running(Dir: String): Boolean;
var
  Locator, Service, List: Variant;
  I: Integer;
  Path: String;
begin
  Result := False;
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\CIMV2');
    List := Service.ExecQuery('SELECT ExecutablePath FROM Win32_Process WHERE Name = ''node.exe''');
    for I := 0 to List.Count - 1 do
    begin
      if not VarIsNull(List.ItemIndex(I).ExecutablePath) then
      begin
        Path := List.ItemIndex(I).ExecutablePath;
        if Pos(Lowercase(AddBackslash(Dir)), Lowercase(Path)) = 1 then Result := True;
      end;
    end;
  except
    { Tanpa WMI pemeriksaan dilewati; file yang sedang dipakai tetap dilaporkan oleh Windows. }
  end;
end;

function HasOtherFiles(Dir: String): Boolean;
var
  F: TFindRec;
begin
  Result := False;
  if FileExists(AddBackslash(Dir) + 'Wastra Video.bat') then Exit;
  if FindFirst(AddBackslash(Dir) + '*', F) then
  try
    repeat
      if (F.Name <> '.') and (F.Name <> '..') then Result := True;
    until Result or not FindNext(F);
  finally
    FindClose(F);
  end;
end;

function NextButtonClick(Page: Integer): Boolean;
begin
  Result := True;
  if (Page = wpSelectDir) and HasOtherFiles(WizardDirValue) then
  begin
    MsgBox(CustomMessage('FolderIsi'), mbError, MB_OK);
    Result := False;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if HasOtherFiles(ExpandConstant('{app}')) then Result := CustomMessage('FolderIsi')
  else if Running(ExpandConstant('{app}')) then Result := CustomMessage('Berjalan');
end;

function InitializeUninstall(): Boolean;
begin
  Result := not Running(ExpandConstant('{app}'));
  if not Result then SuppressibleMsgBox(CustomMessage('Berjalan'), mbError, MB_OK, IDOK);
end;
