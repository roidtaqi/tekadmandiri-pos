// Sembunyikan jendela konsol di Windows saat rilis.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tm_kasir_lib::run()
}

/// Pustaka WebView2 memakai `EventSetInformation` (hanya untuk catatan internal
/// Microsoft) yang belum ada di Windows 7. Simbol impornya diisi fungsi kosong,
/// supaya aplikasi tidak ditolak Windows 7 saat dibuka.
#[cfg(all(windows, target_vendor = "win7", target_arch = "x86"))]
mod win7 {
    use std::ffi::c_void;

    type EventSetInformation = extern "system" fn(u64, i32, *const c_void, u32) -> u32;

    extern "system" fn kosong(_: u64, _: i32, _: *const c_void, _: u32) -> u32 {
        50 // ERROR_NOT_SUPPORTED
    }

    // Kompilator menambah satu garis bawah di depan nama ini (aturan Windows 32-bit).
    #[used]
    #[export_name = "_imp__EventSetInformation@20"]
    static IMPOR: EventSetInformation = kosong;
}
