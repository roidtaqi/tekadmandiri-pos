# Memastikan aplikasi tidak memakai fungsi yang tidak ada di Windows 7.
# Satu saja terpakai, aplikasi langsung ditolak Windows 7 saat dibuka.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'

$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -property installationPath
$dumpbin = Get-ChildItem "$vs\VC\Tools\MSVC\*\bin\Hostx64\x64\dumpbin.exe" | Select-Object -First 1
$impor = & $dumpbin /nologo /imports $Exe
$impor | Write-Host

$terlarang = @(
  # File sistem yang baru ada setelah Windows 7
  'api-ms-win-', 'combase\.dll', 'shcore\.dll', 'vcruntime', 'msvcp', 'ucrtbase',
  # Fungsi yang baru ada setelah Windows 7
  'ProcessPrng', 'GetSystemTimePreciseAsFileTime', 'WaitOnAddress', 'WakeByAddress',
  'RoOriginate', 'RoGetActivationFactory', 'GetDpiFor', 'SetProcessDpiAwarenessContext',
  'AdjustWindowRectExForDpi', 'GetSystemMetricsForDpi', 'CreateFile2', 'SetThreadDescription',
  'GetPointerInfo', 'GetPointerTouchInfo', 'GetPointerPenInfo', 'PathCch', 'GetTempPath2',
  'CompareObjectHandles', 'GetCurrentPackage', 'SetFileInformationByName', 'GetFileInformationByName'
)
$pelanggaran = $impor | Select-String -Pattern $terlarang
if ($pelanggaran) { throw "Tidak cocok untuk Windows 7:`n$($pelanggaran -join "`n")" }

$kepala = & $dumpbin /nologo /headers $Exe | Select-String 'subsystem version|operating system version'
$kepala | Write-Host
if ($kepala | Where-Object { [double]($_.Line.Trim() -split ' ')[0] -gt 6.01 }) { throw 'Header exe meminta Windows yang lebih baru.' }
