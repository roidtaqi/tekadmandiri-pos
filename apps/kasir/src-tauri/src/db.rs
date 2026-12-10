//! Data lokal di PC kasir (SQLite): salinan produk, pengaturan, dan antrean
//! transaksi yang belum terkirim ke server. Transaksi tetap aman walau
//! internet putus atau PC mati mendadak (WAL + synchronous=FULL).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

use crate::printer::PrinterConfig;

const MIGRATIONS: &[&str] = &[r#"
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
"#];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StoreInfo {
    pub name: String,
    pub address: String,
    pub phone: String,
    pub footer: String,
    pub has_logo: bool,
}

impl Default for StoreInfo {
    fn default() -> Self {
        Self {
            name: "Toko Tekad Mandiri".into(),
            address: String::new(),
            phone: String::new(),
            footer: "Terima kasih, selamat belanja kembali".into(),
            has_logo: false,
        }
    }
}

pub struct Db {
    conn: Connection,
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
            conn.execute_batch(sql)?;
            conn.pragma_update(None, "user_version", i + 1)?;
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

    /// Mengganti salinan produk dengan data terbaru dari server.
    #[allow(dead_code)] // Dipakai sinkronisasi katalog dari server (tahap berikutnya).
    pub fn replace_catalog(&mut self, products: &[Value], updated_at: &str) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM products", [])?;
        {
            let mut stmt = tx.prepare("INSERT INTO products (id, data, updated_at) VALUES (?1, ?2, ?3)")?;
            for product in products {
                let id = product.get("id").and_then(Value::as_str).unwrap_or_default();
                stmt.execute(params![id, product.to_string(), updated_at])?;
            }
        }
        tx.commit()
    }

    fn setting<T: for<'de> Deserialize<'de> + Default>(&self, key: &str) -> rusqlite::Result<T> {
        let raw: Option<String> =
            self.conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| row.get(0)).optional()?;
        Ok(raw.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
    }

    #[allow(dead_code)] // Dipakai layar Pengaturan (tahap berikutnya).
    pub fn set_setting<T: Serialize>(&self, key: &str, value: &T) -> rusqlite::Result<()> {
        let json = serde_json::to_string(value).expect("pengaturan bisa diserialisasi");
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, json],
        )?;
        Ok(())
    }

    pub fn store(&self) -> rusqlite::Result<StoreInfo> {
        self.setting("store")
    }

    pub fn printer(&self) -> rusqlite::Result<PrinterConfig> {
        self.setting("printer")
    }

    /// Menyimpan transaksi dan memberi nomor struk TM-YYYYMMDD-NNNN per hari.
    /// Idempoten: id yang sama mengembalikan nomor struk yang sudah ada.
    pub fn save_sale(&mut self, sale: &Value, local_day: &str) -> Result<String, String> {
        let id = sale.get("id").and_then(Value::as_str).ok_or("Transaksi tanpa id.")?;
        let created_at = sale.get("createdAt").and_then(Value::as_str).ok_or("Transaksi tanpa waktu.")?;
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;

        let existing: Option<String> = tx
            .query_row("SELECT receipt_number FROM sales WHERE id = ?1", [id], |row| row.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some(number) = existing {
            return Ok(number);
        }

        let count: i64 = tx
            .query_row("SELECT COUNT(*) FROM sales WHERE local_day = ?1", [local_day], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        let number = format!("TM-{local_day}-{:04}", count + 1);
        tx.execute(
            "INSERT INTO sales (id, receipt_number, local_day, created_at, data) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, number, local_day, created_at, sale.to_string()],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(number)
    }

    pub fn pending_sales(&self) -> rusqlite::Result<i64> {
        self.conn.query_row("SELECT COUNT(*) FROM sales WHERE synced_at IS NULL", [], |row| row.get(0))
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
        assert_eq!(db.save_sale(&sale("a"), "20261210").unwrap(), "TM-20261210-0001");
        assert_eq!(db.save_sale(&sale("b"), "20261210").unwrap(), "TM-20261210-0002");
        assert_eq!(db.save_sale(&sale("a"), "20261210").unwrap(), "TM-20261210-0001");
        assert_eq!(db.save_sale(&sale("c"), "20261211").unwrap(), "TM-20261211-0001");
        assert_eq!(db.pending_sales().unwrap(), 3);
    }

    #[test]
    fn stores_catalog_and_settings() {
        let mut db = Db::in_memory().unwrap();
        db.replace_catalog(&[json!({"id": "p1", "name": "Aqua"})], "2026-12-10").unwrap();
        assert_eq!(db.load_catalog().unwrap()[0]["name"], "Aqua");
        assert_eq!(db.store().unwrap(), StoreInfo::default());
        db.set_setting("printer", &PrinterConfig::Port { path: "COM3".into() }).unwrap();
        assert_eq!(db.printer().unwrap(), PrinterConfig::Port { path: "COM3".into() });
    }

    #[test]
    fn survives_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kasir.db");
        Db::open(&path).unwrap().save_sale(&sale("a"), "20261210").unwrap();
        assert_eq!(Db::open(&path).unwrap().pending_sales().unwrap(), 1);
    }
}
