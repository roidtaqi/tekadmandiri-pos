# Memastikan aplikasi tidak memakai fungsi yang tidak ada di Windows 7.
# Satu saja terpakai, aplikasi langsung ditolak Windows 7 saat dibuka.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'

$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -property installationPath
$dumpbin = Get-ChildItem "$vs\VC\Tools\MSVC\*\bin\Hostx64\x64\dumpbin.exe" | Select-Object -First 1
$impor = & $dumpbin /nologo /imports $Exe
$impor | Write-Host

# File sistem Windows 7 yang boleh dipakai. File lain belum tentu ada.
$boleh = 'kernel32', 'ntdll', 'user32', 'gdi32', 'advapi32', 'shell32', 'ole32', 'oleaut32', 'shlwapi',
  'comctl32', 'dwmapi', 'imm32', 'msimg32', 'bcrypt', 'winspool', 'version', 'uxtheme', 'ws2_32', 'rpcrt4'
$dll = $impor | ForEach-Object { if ($_ -match '^\s+(\S+)\.(dll|drv)\s*$') { $Matches[1] } }
if (-not $dll) { throw 'Daftar impor tidak terbaca.' }
$asing = $dll | Where-Object { $_ -notin $boleh }
if ($asing) { throw "File sistem ini tidak ada di Windows 7: $($asing -join ', ')" }

# Fungsi yang baru ada setelah Windows 7, di file sistem yang sudah ada.
$terlarang = @(
  'ProcessPrng', 'GetSystemTimePreciseAsFileTime', 'WaitOnAddress', 'WakeByAddress', 'EventSetInformation',
  'GetDpiFor', 'DpiAwarenessContext', 'ForDpi', 'CreateFile2', 'SetThreadDescription', 'GetPointer',
  'GetTempPath2', 'GetCurrentPackage', 'SetProcessMitigationPolicy', 'GetProcessMitigationPolicy',
  'GetCurrentThreadStackLimits', 'PrefetchVirtualMemory', 'GetOverlappedResultEx', 'FileInformationByName'
)
$pelanggaran = $impor | Select-String -Pattern $terlarang
if ($pelanggaran) { throw "Tidak cocok untuk Windows 7:`n$($pelanggaran -join "`n")" }

$kepala = & $dumpbin /nologo /headers $Exe | Select-String 'subsystem version|operating system version'
$kepala | Write-Host
if ($kepala | Where-Object { [double]($_.Line.Trim() -split ' ')[0] -gt 6.01 }) { throw 'Header exe meminta Windows yang lebih baru.' }
