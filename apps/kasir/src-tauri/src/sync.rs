//! Antrean kirim ke server. Data dibuat di PC kasir lebih dulu (tetap jalan
//! saat internet putus), lalu dikirim berkala oleh tampilan (src/sync.ts).
//! Server menerima kiriman ulang dengan aman (idempoten), jadi bila kiriman
//! terputus di tengah jalan, kirim ulang saja.

use rusqlite::{params, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::Db;
use crate::staff::Result;

/// Banyak transaksi per kiriman, supaya satu kiriman tidak terlalu besar.
pub const SALES_PER_BATCH: i64 = 200;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettings {
    pub server_url: String,
    pub device_key: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outbox {
    pub users: Vec<Value>,
    pub shifts: Vec<Value>,
    pub cash_movements: Vec<Value>,
    pub sales: Vec<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedShift {
    pub id: String,
    /// Keadaan shift yang terkirim. Bila shift ditutup setelah dikirim saat
    /// masih buka, tanda terkirim tidak dipasang dan shift dikirim ulang.
    pub closed: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Synced {
    #[serde(default)]
    pub users: Vec<String>,
    #[serde(default)]
    pub shifts: Vec<SyncedShift>,
    #[serde(default)]
    pub cash_movements: Vec<String>,
    #[serde(default)]
    pub sales: Vec<String>,
}

fn db_err(e: rusqlite::Error) -> String {
    format!("Data kasir gagal dibaca/disimpan: {e}")
}

fn shift_json(row: &Row) -> rusqlite::Result<Value> {
    let notes: Option<String> = row.get("counted_notes")?;
    Ok(json!({
        "id": row.get::<_, String>("id")?,
        "cashierId": row.get::<_, String>("cashier_id")?,
        "openedAt": row.get::<_, String>("opened_at")?,
        "openingCounted": row.get::<_, i64>("opening_counted")?,
        "openingExpected": row.get::<_, Option<i64>>("opening_expected")?,
        "openingReason": row.get::<_, Option<String>>("opening_reason")?,
        "closedAt": row.get::<_, Option<String>>("closed_at")?,
        "countedNotes": notes.and_then(|n| serde_json::from_str::<Value>(&n).ok()),
        "countedCash": row.get::<_, Option<i64>>("counted_cash")?,
        "expectedCash": row.get::<_, Option<i64>>("expected_cash")?,
        "closingReason": row.get::<_, Option<String>>("closing_reason")?,
        "approvedBy": row.get::<_, Option<String>>("approved_by")?,
        "leftInDrawer": row.get::<_, Option<i64>>("left_in_drawer")?,
    }))
}

impl Db {
    pub fn sync_settings(&self) -> Result<SyncSettings> {
        self.setting("sync").map_err(db_err)
    }

    /// Alamat server dan kunci perangkat hanya boleh diubah admin.
    pub fn set_sync_settings(&self, admin_id: &str, admin_pin: &str, settings: &SyncSettings) -> Result<()> {
        self.require_admin(admin_id, admin_pin)?;
        let url = settings.server_url.trim().trim_end_matches('/');
        if !url.is_empty() && !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err("Alamat server harus diawali https://".into());
        }
        let clean = SyncSettings { server_url: url.to_string(), device_key: settings.device_key.trim().to_string() };
        self.set_setting("sync", &clean).map_err(db_err)
    }

    /// Semua data yang belum terkirim, urut sesuai kebutuhan server:
    /// akun, shift, kas masuk/keluar, lalu transaksi.
    pub fn outbox(&self) -> Result<Outbox> {
        let conn = &self.conn;
        let mut users = conn
            .prepare("SELECT id, name, role, is_active, created_at FROM users WHERE synced_at IS NULL ORDER BY created_at")
            .map_err(db_err)?;
        let users = users
            .query_map([], |row| {
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "name": row.get::<_, String>(1)?,
                    "role": row.get::<_, String>(2)?,
                    "isActive": row.get::<_, i64>(3)? == 1,
                    "createdAt": row.get::<_, String>(4)?,
                }))
            })
            .map_err(db_err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_err)?;

        let mut shifts = conn.prepare("SELECT * FROM shifts WHERE synced_at IS NULL ORDER BY opened_at").map_err(db_err)?;
        let shifts = shifts
            .query_map([], shift_json)
            .map_err(db_err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_err)?;

        let mut movements = conn
            .prepare(
                "SELECT id, shift_id, direction, amount, reason, created_at FROM cash_movements
                 WHERE synced_at IS NULL ORDER BY created_at",
            )
            .map_err(db_err)?;
        let cash_movements = movements
            .query_map([], |row| {
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "shiftId": row.get::<_, String>(1)?,
                    "direction": row.get::<_, String>(2)?,
                    "amount": row.get::<_, i64>(3)?,
                    "reason": row.get::<_, String>(4)?,
                    "createdAt": row.get::<_, String>(5)?,
                }))
            })
            .map_err(db_err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_err)?;

        let mut sales = conn
            .prepare("SELECT receipt_number, data FROM sales WHERE synced_at IS NULL ORDER BY created_at LIMIT ?1")
            .map_err(db_err)?;
        let sales = sales
            .query_map([SALES_PER_BATCH], |row| {
                let number: String = row.get(0)?;
                let mut sale: Value = serde_json::from_str(&row.get::<_, String>(1)?).unwrap_or(Value::Null);
                if let Some(object) = sale.as_object_mut() {
                    object.insert("receiptNumber".into(), Value::String(number));
                }
                Ok(sale)
            })
            .map_err(db_err)?
            .filter(|r| !matches!(r, Ok(Value::Null)))
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_err)?;

        Ok(Outbox { users, shifts, cash_movements, sales })
    }

    /// Menandai data yang sudah diterima server.
    pub fn mark_synced(&mut self, synced: &Synced, at: &str) -> Result<()> {
        let tx = self.conn.transaction().map_err(db_err)?;
        for id in &synced.users {
            tx.execute("UPDATE users SET synced_at = ?2 WHERE id = ?1", params![id, at]).map_err(db_err)?;
        }
        for shift in &synced.shifts {
            tx.execute(
                "UPDATE shifts SET synced_at = ?2 WHERE id = ?1 AND (closed_at IS NOT NULL) = ?3",
                params![shift.id, at, shift.closed],
            )
            .map_err(db_err)?;
        }
        for id in &synced.cash_movements {
            tx.execute("UPDATE cash_movements SET synced_at = ?2 WHERE id = ?1", params![id, at]).map_err(db_err)?;
        }
        for id in &synced.sales {
            tx.execute("UPDATE sales SET synced_at = ?2 WHERE id = ?1", params![id, at]).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)
    }

    /// Jumlah data (semua jenis) yang belum terkirim.
    pub fn pending_count(&self) -> Result<i64> {
        self.conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM users WHERE synced_at IS NULL)
                      + (SELECT COUNT(*) FROM shifts WHERE synced_at IS NULL)
                      + (SELECT COUNT(*) FROM cash_movements WHERE synced_at IS NULL)
                      + (SELECT COUNT(*) FROM sales WHERE synced_at IS NULL)",
                [],
                |row| row.get(0),
            )
            .map_err(db_err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::staff::Role;
    use std::collections::BTreeMap;

    #[test]
    fn outbox_then_mark_synced() {
        let mut db = Db::in_memory().unwrap();
        let admin = db.create_first_admin("Bu Admin", "123456").unwrap();
        let kasir = db.add_user(&admin.id, "123456", "Siti", "1111", Role::Kasir).unwrap();
        let shift = db.open_shift(&kasir.id, "1111", 0, None).unwrap();
        db.add_cash_movement(&shift.id, "OUT", 1, "x").unwrap_err(); // laci kosong: kas keluar ditolak
        let sale = json!({ "id": "s1", "createdAt": "2026-12-12T02:00:00Z", "shiftId": shift.id,
            "payments": [{ "method": "CASH", "amount": 5000 }] });
        db.save_sale(&sale, "20261212").unwrap();
        db.add_cash_movement(&shift.id, "OUT", 2000, "beli galon").unwrap();

        let out = db.outbox().unwrap();
        assert_eq!(out.users.len(), 2);
        assert_eq!(out.shifts.len(), 1);
        assert_eq!(out.shifts[0]["closedAt"], Value::Null);
        assert_eq!(out.cash_movements.len(), 1);
        assert_eq!(out.sales[0]["receiptNumber"], "TM-20261212-0001");
        assert_eq!(db.pending_count().unwrap(), 5);

        // Shift dikirim saat masih buka, lalu ditutup sebelum tanda terkirim dipasang.
        let ids = |v: &Vec<Value>| v.iter().map(|x| x["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        let synced = Synced {
            users: ids(&out.users),
            shifts: vec![SyncedShift { id: shift.id.clone(), closed: false }],
            cash_movements: ids(&out.cash_movements),
            sales: ids(&out.sales),
        };
        let notes: BTreeMap<String, i64> = [("2000".to_string(), 1), ("1000".to_string(), 1)].into();
        db.close_shift(&shift.id, &notes, 0, None, None).unwrap();
        db.mark_synced(&synced, "2026-12-12T03:00:00Z").unwrap();

        // Shift yang sudah ditutup tetap menunggu dikirim ulang.
        let again = db.outbox().unwrap();
        assert!(again.users.is_empty() && again.sales.is_empty() && again.cash_movements.is_empty());
        assert_eq!(again.shifts.len(), 1);
        assert_eq!(again.shifts[0]["countedCash"], 3000);
        db.mark_synced(&Synced { shifts: vec![SyncedShift { id: shift.id, closed: true }], ..Default::default() }, "t")
            .unwrap();
        assert_eq!(db.pending_count().unwrap(), 0);
    }

    #[test]
    fn only_admin_changes_server_settings() {
        let db = Db::in_memory().unwrap();
        let admin = db.create_first_admin("Bu Admin", "123456").unwrap();
        let settings = SyncSettings { server_url: "https://pos.example.com/".into(), device_key: " abc ".into() };
        assert!(db.set_sync_settings(&admin.id, "000000", &settings).is_err());
        let bad = SyncSettings { server_url: "pos.example.com".into(), device_key: "abc".into() };
        assert!(db.set_sync_settings(&admin.id, "123456", &bad).is_err());
        db.set_sync_settings(&admin.id, "123456", &settings).unwrap();
        assert_eq!(
            db.sync_settings().unwrap(),
            SyncSettings { server_url: "https://pos.example.com".into(), device_key: "abc".into() }
        );
    }
}
