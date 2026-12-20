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
        PrinterConfig::None => {
            Err("Printer struk belum diatur. Minta admin mengatur printer.".into())
        }
        PrinterConfig::Port { path } => {
            let path = if cfg!(windows) && !path.starts_with(r"\\.\") {
                format!(r"\\.\{path}")
            } else {
                path.clone()
            };
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .open(&path)
                .map_err(|e| format!("Printer di {path} tidak bisa dibuka: {e}"))?;
            file.write_all(bytes)
                .map_err(|e| format!("Gagal mengirim ke printer: {e}"))?;
            file.flush()
                .map_err(|e| format!("Gagal mengirim ke printer: {e}"))
        }
        PrinterConfig::Windows { name } => windows_raw::send(name, bytes),
    }
}

/// Nama printer yang terpasang di Windows (seperti di "Printers & scanners").
pub fn installed_printers() -> Vec<String> {
    let mut names = windows_raw::installed();
    names.sort_by_key(|n| n.to_lowercase());
    names.dedup();
    names
}

/// Port yang ada di PC ini (COM/LPT di Windows; lp/ttyUSB di Linux), untuk
/// printer atau laci yang dicolok langsung ke PC.
pub fn available_ports() -> Vec<String> {
    let mut ports = windows_raw::ports();
    ports.sort_by_key(|n| natural_key(n));
    ports.dedup();
    ports
}

/// COM2 sebelum COM10.
fn natural_key(name: &str) -> (String, u32) {
    let digits = name.len() - name.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    let (head, tail) = name.split_at(name.len() - digits);
    (head.to_string(), tail.parse().unwrap_or(0))
}

#[cfg(windows)]
mod windows_raw {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, EnumPrintersW, OpenPrinterW, StartDocPrinterW,
        StartPagePrinter, WritePrinter, DOC_INFO_1W, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL,
        PRINTER_HANDLE, PRINTER_INFO_4W,
    };
    use windows_sys::Win32::Storage::FileSystem::QueryDosDeviceW;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// SAFETY: `p` harus null atau menunjuk ke teks UTF-16 yang diakhiri 0.
    unsafe fn from_wide(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, len))
    }

    pub fn installed() -> Vec<String> {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed: u32 = 0;
        let mut count: u32 = 0;
        // SAFETY: panggilan pertama hanya menanyakan ukuran buffer; panggilan
        // kedua mengisi buffer `u64` (rata untuk PRINTER_INFO_4W) sebesar itu.
        unsafe {
            EnumPrintersW(flags, null(), 4, null_mut(), 0, &mut needed, &mut count);
            if needed == 0 {
                return Vec::new();
            }
            let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
            if EnumPrintersW(
                flags,
                null(),
                4,
                buf.as_mut_ptr().cast(),
                needed,
                &mut needed,
                &mut count,
            ) == 0
            {
                return Vec::new();
            }
            let infos =
                std::slice::from_raw_parts(buf.as_ptr() as *const PRINTER_INFO_4W, count as usize);
            infos
                .iter()
                .map(|info| from_wide(info.pPrinterName))
                .filter(|n| !n.is_empty())
                .collect()
        }
    }

    pub fn ports() -> Vec<String> {
        let mut size = 64 * 1024;
        loop {
            let mut buf = vec![0u16; size];
            // SAFETY: buffer berukuran `size` hidup selama pemanggilan.
            let len = unsafe { QueryDosDeviceW(null(), buf.as_mut_ptr(), size as u32) } as usize;
            if len == 0 {
                if size >= 4 * 1024 * 1024 {
                    return Vec::new();
                }
                size *= 4; // buffer kurang besar, coba lagi
                continue;
            }
            return String::from_utf16_lossy(&buf[..len])
                .split('\0')
                .filter(|n| {
                    let upper = n.to_ascii_uppercase();
                    (upper.starts_with("COM") || upper.starts_with("LPT"))
                        && n.len() > 3
                        && n[3..].chars().all(|c| c.is_ascii_digit())
                })
                .map(str::to_string)
                .collect();
        }
    }

    pub fn send(name: &str, bytes: &[u8]) -> Result<(), String> {
        let printer_name = wide(name);
        let doc_name = wide("Struk");
        let datatype = wide("RAW");
        let mut handle = PRINTER_HANDLE::default();
        // SAFETY: semua pointer menunjuk ke buffer yang hidup selama pemanggilan.
        unsafe {
            if OpenPrinterW(printer_name.as_ptr(), &mut handle, null()) == 0 {
                return Err(format!(
                    "Printer \"{name}\" tidak ditemukan. Cek nama printer di pengaturan."
                ));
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
                    && WritePrinter(
                        handle,
                        bytes.as_ptr().cast(),
                        bytes.len() as u32,
                        &mut written,
                    ) != 0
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
    pub fn installed() -> Vec<String> {
        Vec::new()
    }

    pub fn ports() -> Vec<String> {
        let mut found = Vec::new();
        for dir in ["/dev", "/dev/usb"] {
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if ["lp", "ttyUSB", "ttyACM"]
                    .iter()
                    .any(|p| name.starts_with(p) && name.len() > p.len())
                {
                    found.push(format!("{dir}/{name}"));
                }
            }
        }
        found
    }

    pub fn send(name: &str, _bytes: &[u8]) -> Result<(), String> {
        Err(format!("Printer Windows \"{name}\" hanya bisa dipakai di Windows. Pakai jenis Port di sistem ini."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unconfigured_printer_gives_a_clear_message() {
        assert!(send(&PrinterConfig::None, b"x")
            .unwrap_err()
            .contains("belum diatur"));
    }

    #[cfg(unix)]
    #[test]
    fn writes_to_a_port_path() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let config = PrinterConfig::Port {
            path: file.path().to_string_lossy().into(),
        };
        send(&config, b"\x1b@hello").unwrap();
        assert_eq!(std::fs::read(file.path()).unwrap(), b"\x1b@hello");
    }

    #[test]
    fn ports_sort_naturally() {
        let mut ports = vec![
            "COM10".to_string(),
            "COM2".into(),
            "LPT1".into(),
            "COM1".into(),
        ];
        ports.sort_by_key(|n| natural_key(n));
        assert_eq!(ports, ["COM1", "COM2", "COM10", "LPT1"]);
    }

    #[test]
    fn config_json_shape() {
        let c: PrinterConfig =
            serde_json::from_str(r#"{"kind":"windows","name":"POS-58"}"#).unwrap();
        assert_eq!(
            c,
            PrinterConfig::Windows {
                name: "POS-58".into()
            }
        );
    }
}
