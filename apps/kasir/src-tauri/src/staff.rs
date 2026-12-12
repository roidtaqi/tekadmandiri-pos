//! Akun kasir/admin dengan PIN, dan shift kasir di PC toko.
//!
//! Aturan (disetujui Roid, 10 Desember 2026):
//! - Buka shift: kasir menghitung uang di laci dan mengetiknya sendiri (tidak
//!   diisi otomatis). Bila beda dengan uang yang ditinggal shift sebelumnya,
//!   alasan wajib diisi.
//! - Tutup shift: hitung buta. Kasir mengisi jumlah tiap pecahan dulu, baru
//!   sistem menunjukkan selisih. Setiap selisih wajib beralasan; selisih di
//!   atas Rp20.000 juga butuh PIN admin.
//! - Kas keluar cukup dengan alasan, tanpa PIN.

use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::db::Db;

/// Selisih kas di atas ini butuh PIN admin saat tutup shift.
pub const ADMIN_APPROVAL_DIFFERENCE: i64 = 20_000;
/// Salah PIN sebanyak ini mengunci akun sebentar.
const MAX_FAILED_PIN: i64 = 5;
const LOCK_SECONDS: i64 = 60;
/// Pecahan yang dihitung saat tutup shift (uang kertas dan koin).
pub const COUNT_DENOMINATIONS: &[i64] = &[100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "UPPERCASE")]
pub enum Role {
    Kasir,
    Admin,
}

impl Role {
    fn as_str(self) -> &'static str {
        match self {
            Role::Kasir => "KASIR",
            Role::Admin => "ADMIN",
        }
    }

    fn parse(s: &str) -> Role {
        if s == "ADMIN" {
            Role::Admin
        } else {
            Role::Kasir
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct User {
    pub id: String,
    pub name: String,
    pub role: Role,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Shift {
    pub id: String,
    pub cashier_id: String,
    pub cashier_name: String,
    pub opened_at: String,
    pub opening_counted: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShiftSummary {
    pub shift_id: String,
    pub opening_counted: i64,
    pub cash_sales: i64,
    pub cash_in: i64,
    pub cash_out: i64,
    pub expected_cash: i64,
    pub transactions: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClosedShift {
    pub counted_cash: i64,
    pub expected_cash: i64,
    pub difference: i64,
    pub left_in_drawer: i64,
}

pub type Result<T> = std::result::Result<T, String>;

fn db_err(e: rusqlite::Error) -> String {
    format!("Data kasir gagal dibaca/disimpan: {e}")
}

fn now() -> String {
    chrono::Local::now().to_rfc3339()
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn validate_pin(pin: &str) -> Result<()> {
    if !(4..=6).contains(&pin.len()) || !pin.chars().all(|c| c.is_ascii_digit()) {
        return Err("PIN harus 4 sampai 6 angka.".into());
    }
    Ok(())
}

fn hash_pin(pin: &str) -> Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pin.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("PIN gagal disimpan: {e}"))
}

fn pin_matches(pin: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|parsed| Argon2::default().verify_password(pin.as_bytes(), &parsed).is_ok())
}

/// Total uang dari hitungan per pecahan, misalnya {"100000": 3, "500": 4}.
pub fn count_total(notes: &BTreeMap<String, i64>) -> Result<i64> {
    let mut total = 0i64;
    for (denomination, count) in notes {
        let value: i64 = denomination.parse().map_err(|_| format!("Pecahan {denomination} tidak dikenal."))?;
        if !COUNT_DENOMINATIONS.contains(&value) {
            return Err(format!("Pecahan {denomination} tidak dikenal."));
        }
        if *count < 0 {
            return Err("Jumlah lembar tidak boleh minus.".into());
        }
        total += value * count;
    }
    Ok(total)
}

impl Db {
    pub fn has_admin(&self) -> Result<bool> {
        self.conn
            .query_row("SELECT EXISTS (SELECT 1 FROM users WHERE role = 'ADMIN' AND is_active = 1)", [], |r| r.get(0))
            .map_err(db_err)
    }

    fn insert_user(&self, name: &str, role: Role, pin: &str) -> Result<User> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 30 {
            return Err("Nama harus diisi, paling panjang 30 huruf.".into());
        }
        validate_pin(pin)?;
        let id = new_id();
        self.conn
            .execute(
                "INSERT INTO users (id, name, role, pin_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, name, role.as_str(), hash_pin(pin)?, now()],
            )
            .map_err(|e| match e {
                rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => {
                    format!("Nama \"{name}\" sudah dipakai. Pakai nama lain.")
                }
                e => db_err(e),
            })?;
        Ok(User { id, name: name.to_string(), role })
    }

    /// Hanya untuk pertama kali aplikasi dibuka: membuat akun admin.
    pub fn create_first_admin(&self, name: &str, pin: &str) -> Result<User> {
        if self.has_admin()? {
            return Err("Admin sudah ada.".into());
        }
        self.insert_user(name, Role::Admin, pin)
    }

    /// Admin menambah kasir (atau admin lain) setelah mengetik PIN-nya.
    pub fn add_user(&self, admin_id: &str, admin_pin: &str, name: &str, pin: &str, role: Role) -> Result<User> {
        self.require_admin(admin_id, admin_pin)?;
        self.insert_user(name, role, pin)
    }

    pub fn list_users(&self) -> Result<Vec<User>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, role FROM users WHERE is_active = 1 ORDER BY role = 'ADMIN', lower(name)")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| {
                Ok(User { id: r.get(0)?, name: r.get(1)?, role: Role::parse(&r.get::<_, String>(2)?) })
            })
            .map_err(db_err)?;
        rows.collect::<rusqlite::Result<_>>().map_err(db_err)
    }

    /// Cek PIN. Salah 5 kali berturut-turut mengunci akun selama 1 menit.
    pub fn verify_pin(&self, user_id: &str, pin: &str) -> Result<User> {
        let row: Option<(String, String, String, i64, Option<String>)> = self
            .conn
            .query_row(
                "SELECT name, role, pin_hash, failed_attempts, locked_until FROM users WHERE id = ?1 AND is_active = 1",
                [user_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(db_err)?;
        let (name, role, hash, failed, locked_until) = row.ok_or("Akun tidak ditemukan.")?;

        let now = chrono::Local::now();
        if let Some(until) = locked_until.and_then(|t| chrono::DateTime::parse_from_rfc3339(&t).ok()) {
            if until > now {
                let wait = (until.timestamp() - now.timestamp()).max(1);
                return Err(format!("Terlalu sering salah PIN. Coba lagi {wait} detik lagi."));
            }
        }

        if pin_matches(pin, &hash) {
            self.conn
                .execute("UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?1", [user_id])
                .map_err(db_err)?;
            return Ok(User { id: user_id.to_string(), name, role: Role::parse(&role) });
        }

        let failed = failed + 1;
        let lock = (failed >= MAX_FAILED_PIN).then(|| (now + chrono::Duration::seconds(LOCK_SECONDS)).to_rfc3339());
        self.conn
            .execute(
                "UPDATE users SET failed_attempts = ?2, locked_until = ?3 WHERE id = ?1",
                params![user_id, if lock.is_some() { 0 } else { failed }, lock],
            )
            .map_err(db_err)?;
        Err("PIN salah. Coba lagi.".into())
    }

    pub(crate) fn require_admin(&self, admin_id: &str, admin_pin: &str) -> Result<User> {
        let user = self.verify_pin(admin_id, admin_pin)?;
        if user.role != Role::Admin {
            return Err("Butuh PIN admin.".into());
        }
        Ok(user)
    }

    pub fn current_shift(&self) -> Result<Option<Shift>> {
        self.conn
            .query_row(
                "SELECT s.id, s.cashier_id, u.name, s.opened_at, s.opening_counted
                 FROM shifts s JOIN users u ON u.id = s.cashier_id WHERE s.closed_at IS NULL",
                [],
                |r| {
                    Ok(Shift {
                        id: r.get(0)?,
                        cashier_id: r.get(1)?,
                        cashier_name: r.get(2)?,
                        opened_at: r.get(3)?,
                        opening_counted: r.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(db_err)
    }

    /// Uang yang ditinggal di laci oleh shift terakhir yang sudah ditutup.
    pub fn previous_drawer(&self) -> Result<Option<i64>> {
        self.conn
            .query_row(
                "SELECT left_in_drawer FROM shifts WHERE closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)
    }

    /// Buka shift. `counted` diketik kasir dari hitungan laci.
    pub fn open_shift(&self, cashier_id: &str, pin: &str, counted: i64, reason: Option<&str>) -> Result<Shift> {
        let cashier = self.verify_pin(cashier_id, pin)?;
        if counted < 0 {
            return Err("Uang di laci tidak boleh minus.".into());
        }
        if let Some(open) = self.current_shift()? {
            return Err(format!("Shift {} masih terbuka. Tutup dulu shift itu.", open.cashier_name));
        }
        let expected = self.previous_drawer()?;
        let reason = reason.map(str::trim).filter(|r| !r.is_empty());
        if expected.is_some_and(|e| e != counted) && reason.is_none() {
            return Err("Uang di laci beda dengan saat shift sebelumnya ditutup. Tulis alasannya.".into());
        }
        let id = new_id();
        let opened_at = now();
        self.conn
            .execute(
                "INSERT INTO shifts (id, cashier_id, opened_at, opening_counted, opening_expected, opening_reason)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![id, cashier.id, opened_at, counted, expected, reason],
            )
            .map_err(db_err)?;
        Ok(Shift { id, cashier_id: cashier.id, cashier_name: cashier.name, opened_at, opening_counted: counted })
    }

    pub fn add_cash_movement(&self, shift_id: &str, direction: &str, amount: i64, reason: &str) -> Result<()> {
        if !matches!(direction, "IN" | "OUT") {
            return Err("Jenis kas tidak dikenal.".into());
        }
        if amount <= 0 {
            return Err("Jumlah uang harus lebih dari 0.".into());
        }
        if reason.trim().is_empty() {
            return Err("Tulis alasannya, misalnya: beli galon.".into());
        }
        if self.current_shift()?.map(|s| s.id).as_deref() != Some(shift_id) {
            return Err("Shift sudah ditutup.".into());
        }
        if direction == "OUT" && amount > self.shift_summary(shift_id)?.expected_cash {
            return Err("Uang keluar lebih besar dari isi laci.".into());
        }
        self.conn
            .execute(
                "INSERT INTO cash_movements (id, shift_id, direction, amount, reason, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![new_id(), shift_id, direction, amount, reason.trim(), now()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn shift_summary(&self, shift_id: &str) -> Result<ShiftSummary> {
        self.conn
            .query_row(
                "SELECT s.opening_counted,
                    COALESCE((SELECT SUM(cash_total) FROM sales WHERE shift_id = s.id), 0),
                    COALESCE((SELECT COUNT(*) FROM sales WHERE shift_id = s.id), 0),
                    COALESCE((SELECT SUM(amount) FROM cash_movements WHERE shift_id = s.id AND direction = 'IN'), 0),
                    COALESCE((SELECT SUM(amount) FROM cash_movements WHERE shift_id = s.id AND direction = 'OUT'), 0)
                 FROM shifts s WHERE s.id = ?1",
                [shift_id],
                |r| {
                    let opening: i64 = r.get(0)?;
                    let (cash_sales, transactions, cash_in, cash_out): (i64, i64, i64, i64) =
                        (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
                    Ok(ShiftSummary {
                        shift_id: shift_id.to_string(),
                        opening_counted: opening,
                        cash_sales,
                        cash_in,
                        cash_out,
                        expected_cash: opening + cash_sales + cash_in - cash_out,
                        transactions,
                    })
                },
            )
            .optional()
            .map_err(db_err)?
            .ok_or_else(|| "Shift tidak ditemukan.".to_string())
    }

    /// Tutup shift dengan hitungan per pecahan. Bila ada selisih, alasan wajib;
    /// bila selisih di atas Rp20.000, PIN admin juga wajib.
    pub fn close_shift(
        &self,
        shift_id: &str,
        notes: &BTreeMap<String, i64>,
        left_in_drawer: i64,
        reason: Option<&str>,
        approver: Option<(&str, &str)>,
    ) -> Result<ClosedShift> {
        if self.current_shift()?.map(|s| s.id).as_deref() != Some(shift_id) {
            return Err("Shift ini sudah ditutup.".into());
        }
        let counted = count_total(notes)?;
        let expected = self.shift_summary(shift_id)?.expected_cash;
        let difference = counted - expected;
        let reason = reason.map(str::trim).filter(|r| !r.is_empty());
        if difference != 0 && reason.is_none() {
            return Err("Ada selisih kas. Tulis alasannya.".into());
        }
        let approved_by = if difference.abs() > ADMIN_APPROVAL_DIFFERENCE {
            let (admin_id, admin_pin) = approver.ok_or("Selisih lebih dari Rp20.000. Minta admin mengetik PIN.")?;
            Some(self.require_admin(admin_id, admin_pin)?.id)
        } else {
            None
        };
        if !(0..=counted).contains(&left_in_drawer) {
            return Err("Uang yang ditinggal di laci tidak boleh lebih dari hasil hitungan.".into());
        }
        let notes_json = serde_json::to_string(notes).expect("hitungan pecahan bisa disimpan");
        self.conn
            .execute(
                "UPDATE shifts SET closed_at = ?2, counted_notes = ?3, counted_cash = ?4, expected_cash = ?5,
                    closing_reason = ?6, approved_by = ?7, left_in_drawer = ?8, synced_at = NULL
                 WHERE id = ?1 AND closed_at IS NULL",
                params![shift_id, now(), notes_json, counted, expected, reason, approved_by, left_in_drawer],
            )
            .map_err(db_err)?;
        Ok(ClosedShift { counted_cash: counted, expected_cash: expected, difference, left_in_drawer })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn notes(pairs: &[(i64, i64)]) -> BTreeMap<String, i64> {
        pairs.iter().map(|(d, c)| (d.to_string(), *c)).collect()
    }

    fn setup() -> (Db, User, User) {
        let db = Db::in_memory().unwrap();
        let admin = db.create_first_admin("Bu Admin", "123456").unwrap();
        let kasir = db.add_user(&admin.id, "123456", "Siti", "1111", Role::Kasir).unwrap();
        (db, admin, kasir)
    }

    fn sell(db: &mut Db, shift_id: &str, id: &str, payments: serde_json::Value) {
        let sale = json!({ "id": id, "createdAt": "2026-12-10T02:00:00Z", "shiftId": shift_id, "payments": payments });
        db.save_sale(&sale, "20261210").unwrap();
    }

    #[test]
    fn first_admin_then_cashiers() {
        let (db, admin, kasir) = setup();
        assert!(db.has_admin().unwrap());
        assert!(db.create_first_admin("Lain", "9999").is_err());
        assert_eq!(db.list_users().unwrap(), vec![kasir.clone(), admin.clone()]);
        assert!(db.add_user(&kasir.id, "1111", "Budi", "2222", Role::Kasir).unwrap_err().contains("PIN admin"));
        assert!(db.add_user(&admin.id, "123456", "siti", "2222", Role::Kasir).unwrap_err().contains("sudah dipakai"));
        assert!(db.add_user(&admin.id, "123456", "Budi", "12a4", Role::Kasir).unwrap_err().contains("4 sampai 6"));
    }

    #[test]
    fn pin_is_hashed_and_locks_after_five_failures() {
        let (db, _, kasir) = setup();
        let hash: String = db.conn.query_row("SELECT pin_hash FROM users WHERE id = ?1", [&kasir.id], |r| r.get(0)).unwrap();
        assert!(!hash.contains("1111"));
        assert_eq!(db.verify_pin(&kasir.id, "1111").unwrap().name, "Siti");
        for _ in 0..5 {
            assert!(db.verify_pin(&kasir.id, "0000").unwrap_err().contains("PIN salah"));
        }
        assert!(db.verify_pin(&kasir.id, "1111").unwrap_err().contains("Terlalu sering"));
    }

    #[test]
    fn opening_count_must_match_previous_drawer_or_have_reason() {
        let (db, _, kasir) = setup();
        let first = db.open_shift(&kasir.id, "1111", 200_000, None).unwrap();
        assert!(db.open_shift(&kasir.id, "1111", 200_000, None).unwrap_err().contains("masih terbuka"));
        db.close_shift(&first.id, &notes(&[(100_000, 2)]), 150_000, None, None).unwrap();

        assert!(db.open_shift(&kasir.id, "1111", 140_000, None).unwrap_err().contains("alasan"));
        let second = db.open_shift(&kasir.id, "1111", 140_000, Some("diambil pemilik 10.000")).unwrap();
        assert_eq!(second.opening_counted, 140_000);
    }

    #[test]
    fn closing_is_blind_and_differences_need_reason_and_admin_pin() {
        let (mut db, admin, kasir) = setup();
        let shift = db.open_shift(&kasir.id, "1111", 100_000, None).unwrap();
        sell(&mut db, &shift.id, "a", json!([{ "method": "CASH", "amount": 37_500 }]));
        sell(&mut db, &shift.id, "b", json!([{ "method": "CASH", "amount": 20_000 }, { "method": "QRIS", "amount": 17_500 }]));
        db.add_cash_movement(&shift.id, "OUT", 7_500, "beli galon").unwrap();
        assert!(db.add_cash_movement(&shift.id, "OUT", 5_000, " ").unwrap_err().contains("alasan"));

        let summary = db.shift_summary(&shift.id).unwrap();
        assert_eq!(summary.expected_cash, 100_000 + 57_500 - 7_500);
        assert_eq!(summary.transactions, 2);

        // Pas: 150.000
        let exact = notes(&[(100_000, 1), (50_000, 1)]);
        // Kurang 25.000: perlu alasan dan PIN admin.
        let short = notes(&[(100_000, 1), (20_000, 1), (5_000, 1)]);
        assert!(db.close_shift(&shift.id, &short, 0, None, None).unwrap_err().contains("alasan"));
        assert!(db.close_shift(&shift.id, &short, 0, Some("salah kembalian"), None).unwrap_err().contains("PIN"));
        assert!(db
            .close_shift(&shift.id, &short, 0, Some("salah kembalian"), Some((&kasir.id, "1111")))
            .unwrap_err()
            .contains("PIN admin"));
        let closed = db.close_shift(&shift.id, &short, 100_000, Some("salah kembalian"), Some((&admin.id, "123456"))).unwrap();
        assert_eq!(closed.difference, -25_000);
        assert!(db.close_shift(&shift.id, &exact, 0, None, None).unwrap_err().contains("sudah ditutup"));
    }

    #[test]
    fn small_difference_needs_reason_only_and_sales_need_open_shift() {
        let (mut db, _, kasir) = setup();
        let shift = db.open_shift(&kasir.id, "1111", 0, None).unwrap();
        sell(&mut db, &shift.id, "a", json!([{ "method": "CASH", "amount": 10_000 }]));
        let closed = db.close_shift(&shift.id, &notes(&[(5_000, 1), (500, 2)]), 0, Some("kembalian kurang"), None).unwrap();
        assert_eq!(closed.difference, -4_000);
        let late = json!({ "id": "c", "createdAt": "2026-12-10T03:00:00Z", "shiftId": shift.id, "payments": [] });
        assert!(db.save_sale(&late, "20261210").unwrap_err().contains("Shift sudah ditutup"));
    }

    #[test]
    fn rejects_unknown_denominations() {
        assert!(count_total(&notes(&[(75_000, 1)])).is_err());
        assert_eq!(count_total(&notes(&[(100, 3), (2_000, 2)])).unwrap(), 4_300);
    }
}
