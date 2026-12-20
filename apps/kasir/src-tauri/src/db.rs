//! Data lokal di PC kasir (SQLite): salinan produk, pengaturan, dan antrean
//! transaksi yang belum terkirim ke server. Transaksi tetap aman walau
//! internet putus atau PC mati mendadak (WAL + synchronous=FULL).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

use crate::devices::DeviceSettings;

const MIGRATIONS: &[&str] = &[
    r#"
    CREATE TABLE products (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE sales (
        id TEXT PRIMARY KEY,
        receipt_number TEXT NOT NULL UNIQUE,
        local_day TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL,
        synced_at TEXT
    );
    CREATE INDEX sales_unsynced ON sales (synced_at) WHERE synced_at IS NULL;
    CREATE INDEX sales_day ON sales (local_day);
"#,
    r#"
    -- Akun di PC kasir. PIN disimpan sebagai hash Argon2, tidak pernah polos.
    CREATE TABLE users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('KASIR', 'ADMIN')),
        pin_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        created_at TEXT NOT NULL,
        synced_at TEXT
    );
    CREATE UNIQUE INDEX users_active_name ON users (lower(name)) WHERE is_active = 1;

    -- Satu shift dipegang satu kasir; hanya boleh ada satu shift terbuka di PC ini.
    CREATE TABLE shifts (
        id TEXT PRIMARY KEY,
        cashier_id TEXT NOT NULL REFERENCES users (id),
        opened_at TEXT NOT NULL,
        opening_counted INTEGER NOT NULL,
        opening_expected INTEGER,
        opening_reason TEXT,
        closed_at TEXT,
        counted_notes TEXT,
        counted_cash INTEGER,
        expected_cash INTEGER,
        closing_reason TEXT,
        approved_by TEXT REFERENCES users (id),
        left_in_drawer INTEGER,
        synced_at TEXT
    );
    CREATE UNIQUE INDEX shifts_one_open ON shifts ((1)) WHERE closed_at IS NULL;

    CREATE TABLE cash_movements (
        id TEXT PRIMARY KEY,
        shift_id TEXT NOT NULL REFERENCES shifts (id),
        direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
        amount INTEGER NOT NULL CHECK (amount > 0),
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        synced_at TEXT
    );

    ALTER TABLE sales ADD COLUMN shift_id TEXT REFERENCES shifts (id);
    -- Bagian tunai dari pembayaran (bukan uang yang diterima), untuk menghitung isi laci.
    ALTER TABLE sales ADD COLUMN cash_total INTEGER NOT NULL DEFAULT 0;
"#,
    r#"
    -- Hash PIN kini ikut dikirim ke server (supaya PC kasir lain bisa memakai
    -- akun yang sama). Akun yang sudah terkirim dikirim ulang sekali.
    UPDATE users SET synced_at = NULL;
"#,
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct StoreInfo {
    pub name: String,
    pub address: String,
    pub phone: String,
    pub footer: String,
    pub has_logo: bool,
    /// Banyak huruf per baris struk; diambil dari Pengaturan Alat.
    pub width: u8,
}

/// Nama toko di struk; tetap, tidak diubah dari aplikasi (keputusan pemilik).
pub const STORE_NAME: &str = "Tekad Mandiri";

impl Default for StoreInfo {
    fn default() -> Self {
        Self {
            name: STORE_NAME.into(),
            address: String::new(),
            phone: String::new(),
            footer: "Terima kasih, selamat belanja kembali".into(),
            has_logo: false,
            width: crate::escpos::DEFAULT_WIDTH as u8,
        }
    }
}

pub struct Db {
    pub(crate) conn: Connection,
}

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> rusqlite::Result<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "FULL")?;
        let version: usize = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(version) {
            // Satu migrasi = satu transaksi: jalan seluruhnya atau tidak sama sekali.
            conn.execute_batch(&format!(
                "BEGIN;\n{sql}\nPRAGMA user_version = {};\nCOMMIT;",
                i + 1
            ))?;
        }
        Ok(Self { conn })
    }

    /// Produk disimpan sebagai JSON dengan bentuk `Product` dari @tm/core.
    pub fn load_catalog(&self) -> rusqlite::Result<Vec<Value>> {
        let mut stmt = self.conn.prepare("SELECT data FROM products")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        rows.map(|r| r.map(|s| serde_json::from_str(&s).unwrap_or(Value::Null)))
            .filter(|r| !matches!(r, Ok(Value::Null)))
            .collect()
    }

    /// Mengganti salinan produk dengan data terbaru dari server (atau data contoh).
    pub fn replace_catalog(
        &mut self,
        products: &[Value],
        updated_at: &str,
    ) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM products", [])?;
        {
            let mut stmt =
                tx.prepare("INSERT INTO products (id, data, updated_at) VALUES (?1, ?2, ?3)")?;
            for product in products {
                let id = product
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                stmt.execute(params![id, product.to_string(), updated_at])?;
            }
        }
        tx.commit()
    }

    pub(crate) fn setting<T: for<'de> Deserialize<'de> + Default>(
        &self,
        key: &str,
    ) -> rusqlite::Result<T> {
        let raw: Option<String> = self
            .conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()?;
        Ok(raw
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default())
    }

    pub fn set_setting<T: Serialize>(&self, key: &str, value: &T) -> rusqlite::Result<()> {
        let json = serde_json::to_string(value).expect("pengaturan bisa diserialisasi");
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, json],
        )?;
        Ok(())
    }

    pub fn store(&self) -> rusqlite::Result<StoreInfo> {
        let mut store: StoreInfo = self.setting("store")?;
        store.name = STORE_NAME.into();
        store.width = self.devices()?.columns;
        Ok(store)
    }

    pub fn devices(&self) -> rusqlite::Result<DeviceSettings> {
        self.setting("devices")
    }

    /// Nomor PC kasir ini (dari server saat dipasang lewat kode). PC pertama = 1.
    pub fn pc_number(&self) -> rusqlite::Result<i64> {
        Ok(self.setting::<i64>("pc_number")?.max(1))
    }

    /// Menyimpan transaksi dan memberi nomor struk TM-YYYYMMDD-NNNN per hari.
    /// PC kasir kedua dan seterusnya memakai TM2-, TM3-, dan seterusnya, supaya
    /// nomor struk tidak pernah sama dengan PC lain.
    /// Idempoten: id yang sama mengembalikan nomor struk yang sudah ada.
    pub fn save_sale(&mut self, sale: &Value, local_day: &str) -> Result<String, String> {
        let id = sale
            .get("id")
            .and_then(Value::as_str)
            .ok_or("Transaksi tanpa id.")?;
        let created_at = sale
            .get("createdAt")
            .and_then(Value::as_str)
            .ok_or("Transaksi tanpa waktu.")?;
        let pc = self.pc_number().map_err(|e| e.to_string())?;
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;

        let existing: Option<String> = tx
            .query_row(
                "SELECT receipt_number FROM sales WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some(number) = existing {
            return Ok(number);
        }

        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM sales WHERE local_day = ?1",
                [local_day],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let prefix = if pc > 1 {
            format!("TM{pc}")
        } else {
            "TM".to_string()
        };
        let number = format!("{prefix}-{local_day}-{:04}", count + 1);
        let shift_id = sale.get("shiftId").and_then(Value::as_str);
        if let Some(shift_id) = shift_id {
            let open: Option<String> = tx
                .query_row("SELECT id FROM shifts WHERE closed_at IS NULL", [], |row| {
                    row.get(0)
                })
                .optional()
                .map_err(|e| e.to_string())?;
            if open.as_deref() != Some(shift_id) {
                return Err("Shift sudah ditutup. Buka shift lagi untuk berjualan.".into());
            }
        }
        let cash_total: i64 = sale
            .get("payments")
            .and_then(Value::as_array)
            .map(|parts| {
                parts
                    .iter()
                    .filter(|p| p.get("method").and_then(Value::as_str) == Some("CASH"))
                    .filter_map(|p| p.get("amount").and_then(Value::as_i64))
                    .sum()
            })
            .unwrap_or(0);
        tx.execute(
            "INSERT INTO sales (id, receipt_number, local_day, created_at, data, shift_id, cash_total)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, number, local_day, created_at, sale.to_string(), shift_id, cash_total],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(number)
    }

    #[cfg(test)]
    pub fn pending_sales(&self) -> rusqlite::Result<i64> {
        self.conn.query_row(
            "SELECT COUNT(*) FROM sales WHERE synced_at IS NULL",
            [],
            |row| row.get(0),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sale(id: &str) -> Value {
        json!({ "id": id, "createdAt": "2026-12-10T02:00:00.000Z", "total": 7500 })
    }

    #[test]
    fn numbers_receipts_per_day_and_is_idempotent() {
        let mut db = Db::in_memory().unwrap();
        assert_eq!(
            db.save_sale(&sale("a"), "20261210").unwrap(),
            "TM-20261210-0001"
        );
        assert_eq!(
            db.save_sale(&sale("b"), "20261210").unwrap(),
            "TM-20261210-0002"
        );
        assert_eq!(
            db.save_sale(&sale("a"), "20261210").unwrap(),
            "TM-20261210-0001"
        );
        assert_eq!(
            db.save_sale(&sale("c"), "20261211").unwrap(),
            "TM-20261211-0001"
        );
        assert_eq!(db.pending_sales().unwrap(), 3);

        // PC kasir kedua: awalan TM2 supaya tidak bentrok dengan PC pertama.
        db.set_setting("pc_number", &2).unwrap();
        assert_eq!(
            db.save_sale(&sale("d"), "20261212").unwrap(),
            "TM2-20261212-0001"
        );
    }

    #[test]
    fn stores_catalog_and_settings() {
        let mut db = Db::in_memory().unwrap();
        db.replace_catalog(&[json!({"id": "p1", "name": "Aqua"})], "2026-12-10")
            .unwrap();
        assert_eq!(db.load_catalog().unwrap()[0]["name"], "Aqua");
        assert_eq!(db.store().unwrap(), StoreInfo::default());
        assert_eq!(db.store().unwrap().name, "Tekad Mandiri");
    }

    #[test]
    fn survives_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kasir.db");
        Db::open(&path)
            .unwrap()
            .save_sale(&sale("a"), "20261210")
            .unwrap();
        assert_eq!(Db::open(&path).unwrap().pending_sales().unwrap(), 1);
    }
}
