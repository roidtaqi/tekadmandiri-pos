//! Mengirim byte ESC/POS ke printer tanpa dialog cetak.
//!
//! - `Windows`: lewat spooler Windows dalam mode RAW, memakai nama printer
//!   seperti tampil di "Printers & scanners" (cara paling umum untuk printer USB).
//! - `Port`: tulis langsung ke port/perangkat, misalnya `COM3` di Windows atau
//!   `/dev/usb/lp0` di Linux.

use serde::{Deserialize, Serialize};
use std::io::Write;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum PrinterConfig {
    #[default]
    None,
    Windows {
        name: String,
    },
    Port {
        path: String,
    },
}

pub fn send(config: &PrinterConfig, bytes: &[u8]) -> Result<(), String> {
    match config {
        PrinterConfig::None => Err("Printer struk belum diatur. Minta admin mengatur printer.".into()),
        PrinterConfig::Port { path } => {
            let path = if cfg!(windows) && !path.starts_with(r"\\.\") { format!(r"\\.\{path}") } else { path.clone() };
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .open(&path)
                .map_err(|e| format!("Printer di {path} tidak bisa dibuka: {e}"))?;
            file.write_all(bytes).map_err(|e| format!("Gagal mengirim ke printer: {e}"))?;
            file.flush().map_err(|e| format!("Gagal mengirim ke printer: {e}"))
        }
        PrinterConfig::Windows { name } => windows_raw::send(name, bytes),
    }
}

#[cfg(windows)]
mod windows_raw {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, OpenPrinterW, StartDocPrinterW, StartPagePrinter, WritePrinter,
        DOC_INFO_1W, PRINTER_HANDLE,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn send(name: &str, bytes: &[u8]) -> Result<(), String> {
        let printer_name = wide(name);
        let doc_name = wide("Struk");
        let datatype = wide("RAW");
        let mut handle = PRINTER_HANDLE::default();
        // SAFETY: semua pointer menunjuk ke buffer yang hidup selama pemanggilan.
        unsafe {
            if OpenPrinterW(printer_name.as_ptr(), &mut handle, null()) == 0 {
                return Err(format!("Printer \"{name}\" tidak ditemukan. Cek nama printer di pengaturan."));
            }
            let doc = DOC_INFO_1W {
                pDocName: doc_name.as_ptr() as *mut u16,
                pOutputFile: null_mut(),
                pDatatype: datatype.as_ptr() as *mut u16,
            };
            let result = (|| {
                if StartDocPrinterW(handle, 1, &doc as *const DOC_INFO_1W as *const _) == 0 {
                    return Err("Printer menolak mulai mencetak.".to_string());
                }
                let mut written: u32 = 0;
                let ok = StartPagePrinter(handle) != 0
                    && WritePrinter(handle, bytes.as_ptr().cast(), bytes.len() as u32, &mut written) != 0
                    && written as usize == bytes.len();
                EndPagePrinter(handle);
                EndDocPrinter(handle);
                if ok {
                    Ok(())
                } else {
                    Err("Data struk tidak terkirim penuh ke printer.".to_string())
                }
            })();
            ClosePrinter(handle);
            result
        }
    }
}

#[cfg(not(windows))]
mod windows_raw {
    pub fn send(name: &str, _bytes: &[u8]) -> Result<(), String> {
        Err(format!("Printer Windows \"{name}\" hanya bisa dipakai di Windows. Pakai jenis Port di sistem ini."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unconfigured_printer_gives_a_clear_message() {
        assert!(send(&PrinterConfig::None, b"x").unwrap_err().contains("belum diatur"));
    }

    #[cfg(unix)]
    #[test]
    fn writes_to_a_port_path() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let config = PrinterConfig::Port { path: file.path().to_string_lossy().into() };
        send(&config, b"\x1b@hello").unwrap();
        assert_eq!(std::fs::read(file.path()).unwrap(), b"\x1b@hello");
    }

    #[test]
    fn config_json_shape() {
        let c: PrinterConfig = serde_json::from_str(r#"{"kind":"windows","name":"POS-58"}"#).unwrap();
        assert_eq!(c, PrinterConfig::Windows { name: "POS-58".into() });
    }
}
