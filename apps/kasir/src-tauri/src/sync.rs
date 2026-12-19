//! Antrean kirim ke server. Data dibuat di PC kasir lebih dulu (tetap jalan
//! saat internet putus), lalu dikirim berkala oleh tampilan (src/sync.ts).
//! Server menerima kiriman ulang dengan aman (idempoten), jadi bila kiriman
//! terputus di tengah jalan, kirim ulang saja.

use rusqlite::{params, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::Db;
use crate::staff::{Result, Role};

/// Banyak transaksi per kiriman, supaya satu kiriman tidak terlalu besar.
pub const SALES_PER_BATCH: i64 = 200;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettings {
    pub server_url: String,
    pub device_key: String,
}

/// Akun dari server (dibuat di PC kasir lain), lengkap dengan hash PIN.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUser {
    pub id: String,
    pub name: String,
    pub role: Role,
    pub pin_hash: String,
    pub is_active: bool,
    pub created_at: String,
}

/// Balasan server saat PC baru dipasang dengan kode 6 angka.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    pub server_url: String,
    pub device_key: String,
    pub pc_number: i64,
    pub users: Vec<RemoteUser>,
}

/// Tanda dari server bahwa data percobaan sudah dihapus (tmpos-hapus-percobaan).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataReset {
    pub id: String,
    /// Waktu hapus (ISO 8601). Data yang dibuat sebelum ini ikut dihapus di PC kasir.
    pub at: String,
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

    /// PC baru (belum ada admin) dipasang dengan data dari server: alamat,
    /// kunci perangkat, nomor PC, dan semua akun kasir/admin beserta PIN-nya.
    pub fn apply_pairing(&mut self, pairing: &Pairing) -> Result<()> {
        if self.has_admin()? {
            return Err("PC ini sudah dipakai. Ubah lewat Pengaturan Server dengan PIN admin.".into());
        }
        if !pairing.users.iter().any(|u| u.is_active && u.role == Role::Admin) {
            return Err("Server belum punya akun admin dari PC kasir lama. Buka PC lama dan tunggu sampai semua data terkirim.".into());
        }
        let url = pairing.server_url.trim().trim_end_matches('/');
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err("Alamat server harus diawali https://".into());
        }
        if pairing.device_key.trim().is_empty() || pairing.pc_number < 2 {
            return Err("Balasan server tidak lengkap. Coba lagi.".into());
        }
        let settings = SyncSettings { server_url: url.to_string(), device_key: pairing.device_key.trim().to_string() };
        self.set_setting("sync", &settings).map_err(db_err)?;
        self.set_setting("pc_number", &pairing.pc_number).map_err(db_err)?;
        self.merge_users(&pairing.users)?;
        Ok(())
    }

    /// Menyalin akun dari server. Akun baru ditambah, akun yang sudah ada
    /// diperbarui (nama, peran, PIN, aktif). Akun yang namanya bentrok dengan
    /// akun lain di PC ini dilewati. Mengembalikan banyak akun yang berubah.
    pub fn merge_users(&mut self, users: &[RemoteUser]) -> Result<usize> {
        let tx = self.conn.transaction().map_err(db_err)?;
        let mut changed = 0;
        for user in users {
            if !user.pin_hash.starts_with("$argon2") || user.name.trim().is_empty() {
                continue;
            }
            let role = if user.role == Role::Admin { "ADMIN" } else { "KASIR" };
            let result = tx.execute(
                "INSERT INTO users (id, name, role, pin_hash, is_active, created_at, synced_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
                 ON CONFLICT (id) DO UPDATE SET name = excluded.name, role = excluded.role,
                    pin_hash = excluded.pin_hash, is_active = excluded.is_active
                 WHERE users.name IS NOT excluded.name OR users.role IS NOT excluded.role
                    OR users.pin_hash IS NOT excluded.pin_hash OR users.is_active IS NOT excluded.is_active",
                params![user.id, user.name.trim(), role, user.pin_hash, user.is_active, user.created_at],
            );
            match result {
                Ok(n) => changed += n,
                Err(rusqlite::Error::SqliteFailure(f, _)) if f.code == rusqlite::ErrorCode::ConstraintViolation => {}
                Err(e) => return Err(db_err(e)),
            }
        }
        tx.commit().map_err(db_err)?;
        Ok(changed)
    }

    /// Semua data yang belum terkirim, urut sesuai kebutuhan server:
    /// akun, shift, kas masuk/keluar, lalu transaksi.
    pub fn outbox(&self) -> Result<Outbox> {
        let conn = &self.conn;
        let mut users = conn
            .prepare(
                "SELECT id, name, role, is_active, created_at, pin_hash FROM users WHERE synced_at IS NULL ORDER BY created_at",
            )
            .map_err(db_err)?;
        let users = users
            .query_map([], |row| {
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "name": row.get::<_, String>(1)?,
                    "role": row.get::<_, String>(2)?,
                    "isActive": row.get::<_, i64>(3)? == 1,
                    "createdAt": row.get::<_, String>(4)?,
                    "pinHash": row.get::<_, String>(5)?,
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

    /// Ikut menghapus data percobaan setelah server menghapusnya: penjualan,
    /// shift, dan kas masuk/keluar yang dibuat sebelum waktu hapus (termasuk
    /// shift yang masih terbuka). Akun, barang, dan pengaturan tetap.
    /// Setiap tanda hanya dijalankan sekali. Mengembalikan banyak baris yang dihapus.
    pub fn apply_data_reset(&mut self, reset: &DataReset) -> Result<usize> {
        let done: String = self.setting("data_reset_id").map_err(db_err)?;
        if done == reset.id {
            return Ok(0);
        }
        let tx = self.conn.transaction().map_err(db_err)?;
        // julianday() memahami zona waktu (+07:00 maupun Z), jadi waktu dari layar dan
        // dari Rust bisa dibandingkan dengan waktu server.
        let old_shifts = "SELECT id FROM shifts WHERE julianday(opened_at) < julianday(?1)";
        let mut deleted = 0;
        for sql in [
            format!("DELETE FROM sales WHERE julianday(created_at) < julianday(?1) OR shift_id IN ({old_shifts})"),
            format!("DELETE FROM cash_movements WHERE julianday(created_at) < julianday(?1) OR shift_id IN ({old_shifts})"),
            "DELETE FROM shifts WHERE julianday(opened_at) < julianday(?1)".to_string(),
        ] {
            deleted += tx.execute(&sql, [&reset.at]).map_err(db_err)?;
        }
        tx.execute(
            "INSERT INTO settings (key, value) VALUES ('data_reset_id', ?1)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            [serde_json::to_string(&reset.id).map_err(|e| e.to_string())?],
        )
        .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(deleted)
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
    fn data_reset_removes_trial_sales_shifts_and_cash_once() {
        let mut db = Db::in_memory().unwrap();
        let admin = db.create_first_admin("Bu Admin", "123456").unwrap();
        let kasir = db.add_user(&admin.id, "123456", "Siti", "1111", Role::Kasir).unwrap();
        let shift = db.open_shift(&kasir.id, "1111", 50000, None).unwrap();
        db.add_cash_movement(&shift.id, "OUT", 2000, "coba").unwrap();
        let sale = json!({ "id": "s1", "createdAt": "2026-12-19T02:00:00.000Z", "shiftId": shift.id,
            "payments": [{ "method": "CASH", "amount": 5000 }] });
        db.save_sale(&sale, "20261219").unwrap();
        db.set_setting("pc_number", &2).unwrap();

        // Waktu hapus di masa depan (zona +07:00): semuanya data percobaan, termasuk shift yang masih buka.
        let reset = DataReset { id: "r1".into(), at: "2999-01-01T07:00:00+07:00".into() };
        assert_eq!(db.apply_data_reset(&reset).unwrap(), 3);
        assert_eq!(db.pending_count().unwrap(), 2); // tinggal dua akun
        assert!(db.current_shift().unwrap().is_none());
        assert_eq!(db.list_users().unwrap().len(), 2);
        assert_eq!(db.pc_number().unwrap(), 2);
        // Nomor struk hari itu mulai dari 1 lagi.
        let shift = db.open_shift(&kasir.id, "1111", 0, None).unwrap();
        let again = json!({ "id": "s2", "createdAt": "2026-12-19T03:00:00Z", "shiftId": shift.id, "payments": [] });
        assert_eq!(db.save_sale(&again, "20261219").unwrap(), "TM2-20261219-0001");
        // Tanda yang sama tidak menghapus lagi.
        assert_eq!(db.apply_data_reset(&reset).unwrap(), 0);

        // Tanda baru di masa lalu: data sesudahnya tetap.
        let old = DataReset { id: "r2".into(), at: "2026-12-19T00:00:00Z".into() };
        assert_eq!(db.apply_data_reset(&old).unwrap(), 0);
        assert!(db.current_shift().unwrap().is_some());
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

    fn remote_users(db: &Db) -> Vec<RemoteUser> {
        let mut stmt = db.conn.prepare("SELECT id, name, role, pin_hash, created_at FROM users").unwrap();
        stmt.query_map([], |r| {
            Ok(RemoteUser {
                id: r.get(0)?,
                name: r.get(1)?,
                role: if r.get::<_, String>(2)? == "ADMIN" { Role::Admin } else { Role::Kasir },
                pin_hash: r.get(3)?,
                is_active: true,
                created_at: r.get(4)?,
            })
        })
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap()
    }

    #[test]
    fn new_pc_pairs_and_keeps_the_same_accounts_and_pins() {
        // PC lama: admin dan kasir, hash PIN ikut terkirim ke server.
        let old = Db::in_memory().unwrap();
        let admin = old.create_first_admin("Bu Admin", "123456").unwrap();
        old.add_user(&admin.id, "123456", "Siti", "1111", Role::Kasir).unwrap();
        let out = old.outbox().unwrap();
        assert!(out.users.iter().all(|u| u["pinHash"].as_str().unwrap().starts_with("$argon2")));
        let users = remote_users(&old);

        let mut new = Db::in_memory().unwrap();
        let pairing = Pairing {
            server_url: "https://pos.example.com/".into(),
            device_key: "kunci".into(),
            pc_number: 2,
            users: users.clone(),
        };
        // Server tanpa admin: ditolak, PC tetap kosong.
        let no_admin = Pairing { users: users.iter().filter(|u| u.role == Role::Kasir).cloned().collect(), ..pairing.clone() };
        assert!(new.apply_pairing(&no_admin).unwrap_err().contains("admin"));
        assert!(!new.has_admin().unwrap());

        new.apply_pairing(&pairing).unwrap();
        assert_eq!(new.sync_settings().unwrap().server_url, "https://pos.example.com");
        assert_eq!(new.pc_number().unwrap(), 2);
        assert_eq!(new.list_users().unwrap(), old.list_users().unwrap());
        let siti = new.list_users().unwrap().into_iter().find(|u| u.name == "Siti").unwrap();
        assert!(new.verify_pin(&siti.id, "1111").is_ok());
        // Akun dari server sudah ada di server: tidak perlu dikirim ulang.
        assert_eq!(new.pending_count().unwrap(), 0);
        // Sekali saja: PC yang sudah punya admin tidak bisa dipasang ulang lewat kode.
        assert!(new.apply_pairing(&pairing).is_err());

        // Kasir baru dari PC lain ikut turun; nama bentrok dilewati.
        let budi = old.add_user(&admin.id, "123456", "Budi", "2222", Role::Kasir).unwrap();
        let mut more = remote_users(&old);
        more.push(RemoteUser { id: "lain".into(), name: "siti".into(), ..more[0].clone() });
        assert_eq!(new.merge_users(&more).unwrap(), 1);
        assert!(new.verify_pin(&budi.id, "2222").is_ok());
        assert_eq!(new.merge_users(&more).unwrap(), 0);
    }
}
