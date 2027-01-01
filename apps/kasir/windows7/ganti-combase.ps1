# combase.dll baru ada di Windows 8. Fungsi yang dipakai aplikasi dari sana
# (CoTaskMemAlloc dan sejenisnya) di Windows 7 ada di ole32.dll, jadi nama
# file di daftar impor exe diganti. Panjangnya dijaga sama dengan byte nol.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'

$Exe = (Resolve-Path $Exe).Path
$latin1 = [Text.Encoding]::GetEncoding(28591)
$isi = $latin1.GetString([IO.File]::ReadAllBytes($Exe))
$jumlah = [regex]::Matches($isi, "combase\.dll\0").Count
if ($jumlah -ne 1) { throw "Seharusnya ada 1 combase.dll di exe, ada $jumlah." }
[IO.File]::WriteAllBytes($Exe, $latin1.GetBytes($isi.Replace("combase.dll`0", "ole32.dll`0`0`0")))
Write-Host 'combase.dll diganti ole32.dll.'
