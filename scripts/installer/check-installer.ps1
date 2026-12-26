# Mencoba pemasang seperti pemakai: pasang, buka, pasang ulang di atasnya, lalu copot. MENGUBAH komputer yang menjalankannya
# (registry pemakai, Start Menu), jadi hanya untuk mesin sekali pakai milik GitHub Actions.
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Skrip ini memasang dan mencopot aplikasi sungguhan. Jalankan hanya di GitHub Actions.' }

$app = "$env:LOCALAPPDATA\Programs\Wastra Video"
$menu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Wastra Video.lnk"
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Wastra Video.lnk'
$projects = Join-Path ([Environment]::GetFolderPath('MyVideos')) 'Wastra Video'
$settings = "$env:LOCALAPPDATA\Wastra Video"
$env:PORT = '3790'; $env:WASTRA_NO_BROWSER = '1'

function Assert($ok, $message) { if (-not $ok) { throw $message }; Write-Host "  ok  $message" }
function Install { (Start-Process $Setup '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$env:RUNNER_TEMP\pasang.log" -Wait -PassThru).ExitCode }
function Uninstall { (Start-Process "$app\unins000.exe" '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru).ExitCode }
function Hello { try { Invoke-RestMethod "http://127.0.0.1:$env:PORT/api/hello" -TimeoutSec 2 } catch { $null } }

$code = Install
if ($code) { Get-Content "$env:RUNNER_TEMP\pasang.log" -Tail 40 }
Assert ($code -eq 0) 'terpasang tanpa izin administrator'
Assert ((Test-Path "$app\Wastra Video.bat") -and (Test-Path $menu) -and (Test-Path $desktop)) 'file dan pintasan ada'

New-Item -ItemType Directory -Force $projects, $settings, "$app\tools\contoh" | Out-Null
Set-Content "$projects\proyek-uji.txt" 'jangan hilang'
Set-Content "$settings\pengaturan-uji.txt" 'jangan hilang'
Set-Content "$app\tools\contoh\unduhan.txt" 'fitur yang sudah diunduh'

$run = Start-Process "$app\Wastra Video.bat" -WindowStyle Hidden -PassThru
for ($i = 0; $i -lt 60 -and -not (Hello); $i++) { Start-Sleep -Milliseconds 500 }
Assert (Hello) 'aplikasi menyala dari folder pemasangan'
Assert ((Install) -ne 0) 'pemasangan ditolak selama aplikasi masih berjalan'
Assert ((Uninstall) -ne 0) 'pencopotan ditolak selama aplikasi masih berjalan'
taskkill /PID $run.Id /T /F | Out-Null
Start-Sleep 2

Assert ((Install) -eq 0) 'bisa dipasang lagi di atas yang lama'
Assert (Test-Path "$app\tools\contoh\unduhan.txt") 'fitur yang sudah diunduh tetap ada setelah memperbarui'
Assert ((Uninstall) -eq 0) 'bisa dicopot'
for ($i = 0; $i -lt 20 -and (Test-Path $app); $i++) { Start-Sleep -Milliseconds 500 }
Assert (-not (Test-Path $app) -and -not (Test-Path $menu) -and -not (Test-Path $desktop)) 'folder aplikasi dan pintasan bersih'
Assert ((Test-Path "$projects\proyek-uji.txt") -and (Test-Path "$settings\pengaturan-uji.txt")) 'proyek dan pengaturan pemakai tetap ada'
