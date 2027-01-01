# Mengambil WebView2 109, versi terakhir yang jalan di Windows 7, dari
# Microsoft Update Catalog, lalu membongkarnya ke src-tauri/webview2-109.
# Versi 32-bit dipakai karena jalan di Windows 7 32-bit maupun 64-bit.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$versi = '109.0.1518.140'
# Nama file di katalog memuat SHA-1 isinya.
$sha1 = '179f59bc54d73843d9288a9fd5609de0e507b911'
$katalog = 'https://www.catalog.update.microsoft.com'
$tujuan = Join-Path $PSScriptRoot '..\src-tauri\webview2-109'
$kerja = Join-Path ([IO.Path]::GetTempPath()) 'webview2-109'

if (Test-Path "$tujuan\msedgewebview2.exe") { Write-Host 'WebView2 109 sudah ada.'; exit 0 }
Remove-Item $kerja, $tujuan -Recurse -Force -ErrorAction SilentlyContinue
New-Item $kerja -ItemType Directory | Out-Null

$halaman = (Invoke-WebRequest "$katalog/Search.aspx?q=webview2%20$versi" -UseBasicParsing).Content
$url = $null
foreach ($id in [regex]::Matches($halaman, "goToDetails\(['""]([0-9a-f-]{36})['""]\)") | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique) {
  $isi = @{ updateIDs = "[{""size"":0,""updateID"":""$id"",""uidInfo"":""$id""}]" }
  $unduhan = (Invoke-WebRequest "$katalog/DownloadDialog.aspx" -Method Post -Body $isi -UseBasicParsing).Content
  $cocok = [regex]::Match($unduhan, "https?://[^'""]+$sha1\.exe")
  if ($cocok.Success) { $url = $cocok.Value -replace '^http:', 'https:'; break }
}
if (-not $url) { throw "WebView2 $versi 32-bit tidak ketemu di Microsoft Update Catalog." }

Write-Host "Mengunduh $url"
$paket = Join-Path $kerja 'paket.exe'
Invoke-WebRequest $url -OutFile $paket -UseBasicParsing
if ((Get-FileHash $paket -Algorithm SHA1).Hash -ne $sha1) { throw 'Isi unduhan WebView2 tidak cocok.' }
$ttd = Get-AuthenticodeSignature $paket
if ($ttd.Status -ne 'Valid' -or $ttd.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
  throw "Tanda tangan Microsoft tidak sah: $($ttd.Status)"
}

# Paketnya berlapis (exe > tar > exe > 7z). Bongkar sampai ketemu isinya.
$antrean = [Collections.Generic.Queue[string]]::new()
$antrean.Enqueue($paket)
$inti = $null
for ($n = 0; $antrean.Count -gt 0 -and $n -lt 20 -and -not $inti; $n++) {
  $arsip = $antrean.Dequeue()
  $keluar = Join-Path $kerja "lapis$n"
  & 7z x $arsip "-o$keluar" -y | Out-Null
  Write-Host "Lapis $n dari $(Split-Path $arsip -Leaf):"
  $file = Get-ChildItem $keluar -Recurse -File -ErrorAction SilentlyContinue | Sort-Object Length -Descending
  $file | Select-Object -First 5 | ForEach-Object { Write-Host "  $($_.Length) $($_.FullName.Substring($keluar.Length))" }
  $inti = $file | Where-Object Name -eq 'msedgewebview2.exe' | Select-Object -First 1
  $file | Where-Object Length -gt 50MB | ForEach-Object { $antrean.Enqueue($_.FullName) }
}
if (-not $inti) { throw 'msedgewebview2.exe tidak ketemu di dalam paket.' }
if ($inti.VersionInfo.ProductVersion -ne $versi) { throw "Versi tidak sesuai: $($inti.VersionInfo.ProductVersion)" }

Move-Item $inti.DirectoryName $tujuan
# Bagian pemasang tidak dipakai saat aplikasi jalan.
Remove-Item "$tujuan\Installer" -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Selesai: $((Get-ChildItem $tujuan -Recurse -File | Measure-Object Length -Sum).Sum / 1MB) MB"
