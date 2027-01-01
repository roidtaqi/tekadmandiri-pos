# Memasang installer secara diam-diam, membuka aplikasinya, lalu memotret layar.
# Memastikan aplikasi benar-benar jalan dengan WebView2 109 bawaannya.
param([Parameter(Mandatory)][string]$Installer, [Parameter(Mandatory)][string]$Foto)
$ErrorActionPreference = 'Stop'

Start-Process $Installer -ArgumentList '/S' -Wait
$folder = Join-Path $env:LOCALAPPDATA 'Kasir Tekad Mandiri'
$aplikasi = Start-Process (Join-Path $folder 'tm-kasir.exe') -PassThru
Start-Sleep 20

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$layar = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$gambar = [Drawing.Bitmap]::new($layar.Width, $layar.Height)
[Drawing.Graphics]::FromImage($gambar).CopyFromScreen(0, 0, 0, 0, $gambar.Size)
$gambar.Save($Foto)

$web = Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$folder*" }
$mati = $aplikasi.HasExited
if (-not $mati) { Stop-Process $aplikasi }
if ($mati) { throw "Aplikasi langsung tertutup (kode $($aplikasi.ExitCode))." }
if (-not $web) { throw 'Aplikasi tidak memakai WebView2 109 bawaannya.' }
Write-Host "Jalan dengan WebView2 $($web[0].FileVersion)"
