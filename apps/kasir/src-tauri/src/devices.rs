//! Pengaturan alat yang tersambung ke PC kasir: printer struk, laci uang,
//! dan lebar struk. Diatur admin lewat layar Pengaturan Alat.

use serde::{Deserialize, Serialize};

use crate::db::{Db, StoreInfo, STORE_NAME};
use crate::escpos;
use crate::printer::{self, PrinterConfig};

/// Cara membuka laci uang.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum DrawerConfig {
    /// Kabel laci dicolok ke belakang printer (paling umum).
    #[default]
    Printer,
    /// Laci dicolok ke PC dan tampil sebagai port, misalnya COM3.
    Port { path: String },
    /// Laci USB yang hanya bisa dibuka dengan program dari pabriknya (file .exe).
    Program { path: String },
    /// Tidak ada laci, atau laci dibuka dengan kunci.
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct DeviceSettings {
    pub printer: PrinterConfig,
    /// Banyak huruf per baris struk. Thermal 58 mm = 32, Epson TM-U220 76 mm = 33 atau 40.
    pub columns: u8,
    pub drawer: DrawerConfig,
}

impl Default for DeviceSettings {
    fn default() -> Self {
        Self {
            printer: PrinterConfig::None,
            columns: escpos::DEFAULT_WIDTH as u8,
            drawer: DrawerConfig::Printer,
        }
    }
}

pub const MIN_COLUMNS: u8 = 24;
pub const MAX_COLUMNS: u8 = 48;

impl DeviceSettings {
    pub fn validate(&self) -> Result<(), String> {
        if !(MIN_COLUMNS..=MAX_COLUMNS).contains(&self.columns) {
            return Err(format!(
                "Lebar struk harus antara {MIN_COLUMNS} dan {MAX_COLUMNS} huruf."
            ));
        }
        match &self.printer {
            PrinterConfig::Windows { name } if name.trim().is_empty() => {
                return Err("Pilih printer dulu.".into())
            }
            PrinterConfig::Port { path } if path.trim().is_empty() => {
                return Err("Isi port printer dulu.".into())
            }
            _ => {}
        }
        match &self.drawer {
            DrawerConfig::Port { path } if path.trim().is_empty() => {
                return Err("Isi port laci dulu, misalnya COM3.".into())
            }
            DrawerConfig::Program { path } if path.trim().is_empty() => {
                return Err("Isi letak program pembuka laci dulu.".into())
            }
            _ => {}
        }
        Ok(())
    }

    pub fn width(&self) -> usize {
        usize::from(self.columns.clamp(MIN_COLUMNS, MAX_COLUMNS))
    }

    /// Mencetak baris struk. Bila `open_drawer`, laci ikut dibuka sesuai pengaturan.
    /// Hasil `Ok(Some(..))` berarti struk tercetak tetapi laci gagal dibuka.
    pub fn print(
        &self,
        lines: &[escpos::ReceiptLine],
        open_drawer: bool,
    ) -> Result<Option<String>, String> {
        // Laci yang dicolok ke PC dibuka lebih dulu, sama seperti laci lewat printer,
        // supaya kasir bisa menyiapkan kembalian sambil struk tercetak.
        let drawer_problem = if open_drawer {
            self.open_port_drawer().err()
        } else {
            None
        };
        let kick_via_printer = open_drawer && self.drawer == DrawerConfig::Printer;
        printer::send(
            &self.printer,
            &escpos::encode(lines, kick_via_printer, self.width()),
        )?;
        Ok(drawer_problem)
    }

    /// Tombol Buka Laci di Pengaturan Alat.
    pub fn open_drawer(&self) -> Result<(), String> {
        match &self.drawer {
            DrawerConfig::None => {
                Err("Laci diatur \"Tidak ada\". Pilih cara laci tersambung dulu.".into())
            }
            DrawerConfig::Printer => {
                let mut bytes = vec![0x1B, b'@'];
                bytes.extend(escpos::drawer_kick());
                printer::send(&self.printer, &bytes).map_err(|e| format!("Laci tidak terbuka: {e}"))
            }
            DrawerConfig::Port { .. } | DrawerConfig::Program { .. } => self.open_port_drawer(),
        }
    }

    /// Laci yang tidak lewat printer: port PC sendiri atau program dari pabrik.
    fn open_port_drawer(&self) -> Result<(), String> {
        match &self.drawer {
            DrawerConfig::Port { path } => printer::send(
                &PrinterConfig::Port {
                    path: path.trim().to_string(),
                },
                &escpos::drawer_kick(),
            )
            .map_err(|e| format!("Laci tidak terbuka: {e}")),
            DrawerConfig::Program { path } => {
                run_program(path.trim()).map_err(|e| format!("Laci tidak terbuka: {e}"))
            }
            _ => Ok(()),
        }
    }

    pub fn print_test_page(&self) -> Result<(), String> {
        printer::send(&self.printer, &escpos::test_page(self.width()))
    }
}

/// Batas waktu program pembuka laci; kasir tidak boleh menunggu lama.
const PROGRAM_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// Menjalankan program pembuka laci (tanpa jendela hitam di Windows).
fn run_program(path: &str) -> Result<(), String> {
    let mut command = std::process::Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("program {path} tidak bisa dijalankan ({e})"))?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) if status.success() => return Ok(()),
            Some(status) => {
                return Err(format!(
                    "program {path} gagal (kode {})",
                    status.code().unwrap_or(-1)
                ))
            }
            // Program yang masih jalan sesudah batas waktu dibiarkan; laci biasanya sudah terbuka.
            None if started.elapsed() >= PROGRAM_TIMEOUT => return Ok(()),
            None => std::thread::sleep(std::time::Duration::from_millis(50)),
        }
    }
}

/// Isi struk yang boleh diubah admin. Nama toko tetap.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ReceiptText {
    pub address: String,
    pub phone: String,
    pub footer: String,
}

const MAX_RECEIPT_TEXT: usize = 200;

impl Db {
    /// Menyimpan Pengaturan Alat dan isi struk sekaligus; butuh PIN admin.
    pub fn set_device_settings(
        &self,
        admin_id: &str,
        admin_pin: &str,
        devices: &DeviceSettings,
        receipt: &ReceiptText,
    ) -> Result<(), String> {
        self.require_admin(admin_id, admin_pin)?;
        devices.validate()?;
        let clean = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
        let (address, phone, footer) = (
            clean(&receipt.address),
            clean(&receipt.phone),
            clean(&receipt.footer),
        );
        if [&address, &phone, &footer]
            .iter()
            .any(|s| s.chars().count() > MAX_RECEIPT_TEXT)
        {
            return Err(format!(
                "Tulisan struk terlalu panjang (paling banyak {MAX_RECEIPT_TEXT} huruf)."
            ));
        }
        let current: StoreInfo = self.setting("store").map_err(|e| e.to_string())?;
        let store = StoreInfo {
            name: STORE_NAME.into(),
            address,
            phone,
            footer,
            ..current
        };
        let tidy = DeviceSettings {
            printer: match &devices.printer {
                PrinterConfig::Windows { name } => PrinterConfig::Windows {
                    name: name.trim().into(),
                },
                PrinterConfig::Port { path } => PrinterConfig::Port {
                    path: path.trim().into(),
                },
                PrinterConfig::None => PrinterConfig::None,
            },
            columns: devices.columns,
            drawer: match &devices.drawer {
                DrawerConfig::Port { path } => DrawerConfig::Port {
                    path: path.trim().into(),
                },
                other => other.clone(),
            },
        };
        self.set_setting("store", &store)
            .map_err(|e| e.to_string())?;
        self.set_setting("devices", &tidy)
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::staff::Role;

    #[test]
    fn admin_saves_devices_and_receipt_text() {
        let db = Db::in_memory().unwrap();
        let admin = db.create_first_admin("Admin", "1234").unwrap();
        let kasir = db
            .add_user(&admin.id, "1234", "Siti", "1111", Role::Kasir)
            .unwrap();
        let devices = DeviceSettings {
            printer: PrinterConfig::Windows {
                name: " EPSON TM-U220 Receipt ".into(),
            },
            columns: 33,
            drawer: DrawerConfig::Port {
                path: "COM3".into(),
            },
        };
        let receipt = ReceiptText {
            address: "Jl. Contoh  No. 1".into(),
            phone: "0812".into(),
            footer: "Terima kasih".into(),
        };
        assert!(db
            .set_device_settings(&kasir.id, "1111", &devices, &receipt)
            .is_err());
        assert!(db
            .set_device_settings(&admin.id, "9999", &devices, &receipt)
            .is_err());
        db.set_device_settings(&admin.id, "1234", &devices, &receipt)
            .unwrap();

        let saved = db.devices().unwrap();
        assert_eq!(
            saved.printer,
            PrinterConfig::Windows {
                name: "EPSON TM-U220 Receipt".into()
            }
        );
        assert_eq!(
            saved.drawer,
            DrawerConfig::Port {
                path: "COM3".into()
            }
        );
        let store = db.store().unwrap();
        assert_eq!(store.name, "Tekad Mandiri");
        assert_eq!(store.address, "Jl. Contoh No. 1");
        assert_eq!(store.footer, "Terima kasih");
        assert_eq!(store.width, 33);
    }

    #[test]
    fn default_is_58mm_with_drawer_on_printer() {
        let d = DeviceSettings::default();
        assert_eq!(d.columns, 32);
        assert_eq!(d.drawer, DrawerConfig::Printer);
        assert_eq!(d.printer, PrinterConfig::None);
    }

    #[test]
    fn json_shape_matches_typescript() {
        let d: DeviceSettings = serde_json::from_str(
            r#"{"printer":{"kind":"windows","name":"EPSON TM-U220 Receipt"},"columns":40,"drawer":{"kind":"port","path":"COM3"}}"#,
        )
        .unwrap();
        assert_eq!(
            d.printer,
            PrinterConfig::Windows {
                name: "EPSON TM-U220 Receipt".into()
            }
        );
        assert_eq!(d.columns, 40);
        assert_eq!(
            d.drawer,
            DrawerConfig::Port {
                path: "COM3".into()
            }
        );
        // Pengaturan lama tanpa kolom tertentu tetap terbaca.
        let partial: DeviceSettings = serde_json::from_str(r#"{"columns":33}"#).unwrap();
        assert_eq!(partial.drawer, DrawerConfig::Printer);
    }

    #[test]
    fn rejects_bad_settings() {
        let mut d = DeviceSettings {
            columns: 10,
            ..Default::default()
        };
        assert!(d.validate().unwrap_err().contains("Lebar struk"));
        d.columns = 33;
        d.printer = PrinterConfig::Windows { name: " ".into() };
        assert!(d.validate().unwrap_err().contains("Pilih printer"));
        d.printer = PrinterConfig::Windows { name: "POS".into() };
        d.drawer = DrawerConfig::Port {
            path: String::new(),
        };
        assert!(d.validate().unwrap_err().contains("port laci"));
        d.drawer = DrawerConfig::None;
        assert!(d.validate().is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn drawer_on_its_own_port_gets_the_kick_and_receipt_has_none() {
        let printer_file = tempfile::NamedTempFile::new().unwrap();
        let drawer_file = tempfile::NamedTempFile::new().unwrap();
        let d = DeviceSettings {
            printer: PrinterConfig::Port {
                path: printer_file.path().to_string_lossy().into(),
            },
            columns: 33,
            drawer: DrawerConfig::Port {
                path: drawer_file.path().to_string_lossy().into(),
            },
        };
        let lines = vec![escpos::ReceiptLine::Divider];
        assert_eq!(d.print(&lines, true).unwrap(), None);
        let kick = escpos::drawer_kick();
        assert_eq!(std::fs::read(drawer_file.path()).unwrap(), kick);
        let printed = std::fs::read(printer_file.path()).unwrap();
        assert!(!printed.windows(kick.len()).any(|w| w == kick.as_slice()));
        assert!(printed
            .windows(34)
            .any(|w| w[..33].iter().all(|b| *b == b'-') && w[33] == b'\n'));
    }

    #[cfg(unix)]
    #[test]
    fn broken_drawer_port_still_prints_the_receipt() {
        let printer_file = tempfile::NamedTempFile::new().unwrap();
        let d = DeviceSettings {
            printer: PrinterConfig::Port {
                path: printer_file.path().to_string_lossy().into(),
            },
            columns: 32,
            drawer: DrawerConfig::Port {
                path: "/tidak/ada/laci".into(),
            },
        };
        let problem = d.print(&[escpos::ReceiptLine::Divider], true).unwrap();
        assert!(problem.unwrap().contains("Laci tidak terbuka"));
        assert!(!std::fs::read(printer_file.path()).unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn drawer_program_is_run_and_its_failure_reported() {
        let ok = DeviceSettings {
            drawer: DrawerConfig::Program {
                path: "/usr/bin/true".into(),
            },
            ..Default::default()
        };
        assert!(ok.validate().is_ok());
        ok.open_drawer().unwrap();
        let bad = DeviceSettings {
            drawer: DrawerConfig::Program {
                path: "/usr/bin/false".into(),
            },
            ..Default::default()
        };
        assert!(bad.open_drawer().unwrap_err().contains("gagal"));
        let missing = DeviceSettings {
            drawer: DrawerConfig::Program {
                path: "/tidak/ada.exe".into(),
            },
            ..Default::default()
        };
        assert!(missing
            .open_drawer()
            .unwrap_err()
            .contains("tidak bisa dijalankan"));
        let empty = DeviceSettings {
            drawer: DrawerConfig::Program { path: " ".into() },
            ..Default::default()
        };
        assert!(empty.validate().unwrap_err().contains("program"));
    }

    #[test]
    fn drawer_none_cannot_be_tested() {
        let d = DeviceSettings {
            drawer: DrawerConfig::None,
            ..Default::default()
        };
        assert!(d.open_drawer().is_err());
    }
}
