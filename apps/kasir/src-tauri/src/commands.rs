//! Perintah yang dipanggil dari tampilan React (src/backend/tauri.ts).

use serde_json::Value;
use std::sync::Mutex;
use tauri::State;

use crate::db::{Db, StoreInfo};
use crate::devices::{DeviceSettings, ReceiptText};
use crate::escpos::ReceiptLine;
use crate::printer;

pub struct AppState {
    pub db: Mutex<Db>,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSale {
    receipt_number: String,
}

#[tauri::command]
pub fn load_catalog(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    state.db.lock().map_err(err)?.load_catalog().map_err(err)
}

/// Mengisi data barang contoh, hanya bila belum ada barang sama sekali.
/// Dipakai untuk mencoba aplikasi sebelum tersambung ke server.
#[tauri::command]
pub fn seed_sample_catalog(
    state: State<'_, AppState>,
    products: Vec<Value>,
) -> Result<bool, String> {
    let mut db = state.db.lock().map_err(err)?;
    if !db.load_catalog().map_err(err)?.is_empty() {
        return Ok(false);
    }
    db.replace_catalog(&products, &chrono::Local::now().to_rfc3339())
        .map_err(err)?;
    Ok(true)
}

#[tauri::command]
pub fn get_store(state: State<'_, AppState>) -> Result<StoreInfo, String> {
    state.db.lock().map_err(err)?.store().map_err(err)
}

#[tauri::command]
pub fn save_sale(state: State<'_, AppState>, sale: Value) -> Result<SavedSale, String> {
    let local_day = chrono::Local::now().format("%Y%m%d").to_string();
    let receipt_number = state.db.lock().map_err(err)?.save_sale(&sale, &local_day)?;
    Ok(SavedSale { receipt_number })
}

#[tauri::command]
/// Hasil `Some(pesan)`: struk tercetak, tetapi laci gagal dibuka.
pub fn print_receipt(
    state: State<'_, AppState>,
    lines: Vec<ReceiptLine>,
    open_drawer: bool,
) -> Result<Option<String>, String> {
    let devices = state.db.lock().map_err(err)?.devices().map_err(err)?;
    devices.print(&lines, open_drawer)
}

// ---- Pengaturan Alat (devices.rs) ----

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSettingsView {
    devices: DeviceSettings,
    store: StoreInfo,
}

#[tauri::command]
pub fn device_settings(state: State<'_, AppState>) -> Result<DeviceSettingsView, String> {
    let db = state.db.lock().map_err(err)?;
    Ok(DeviceSettingsView {
        devices: db.devices().map_err(err)?,
        store: db.store().map_err(err)?,
    })
}

#[tauri::command]
pub fn save_device_settings(
    state: State<'_, AppState>,
    admin_id: String,
    admin_pin: String,
    devices: DeviceSettings,
    receipt: ReceiptText,
) -> Result<StoreInfo, String> {
    let db = state.db.lock().map_err(err)?;
    db.set_device_settings(&admin_id, &admin_pin, &devices, &receipt)?;
    db.store().map_err(err)
}

#[tauri::command]
pub fn list_printers() -> Vec<String> {
    printer::installed_printers()
}

#[tauri::command]
pub fn list_ports() -> Vec<String> {
    printer::available_ports()
}

/// Tes memakai pilihan yang sedang diisi (belum disimpan), supaya admin bisa mencoba dulu.
#[tauri::command]
pub fn test_print(devices: DeviceSettings) -> Result<(), String> {
    devices.validate()?;
    devices.print_test_page()
}

#[tauri::command]
pub fn test_drawer(devices: DeviceSettings) -> Result<(), String> {
    devices.validate()?;
    devices.open_drawer()
}

#[tauri::command]
pub fn pending_sales(state: State<'_, AppState>) -> Result<i64, String> {
    state.db.lock().map_err(err)?.pending_count()
}

// ---- Akun dan shift (staff.rs) ----

use crate::staff::{ClosedShift, Role, Shift, ShiftSummary, User};
use std::collections::BTreeMap;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StaffStatus {
    has_admin: bool,
    users: Vec<User>,
    current_shift: Option<Shift>,
    previous_drawer: Option<i64>,
}

#[tauri::command]
pub fn staff_status(state: State<'_, AppState>) -> Result<StaffStatus, String> {
    let db = state.db.lock().map_err(err)?;
    Ok(StaffStatus {
        has_admin: db.has_admin()?,
        users: db.list_users()?,
        current_shift: db.current_shift()?,
        previous_drawer: db.previous_drawer()?,
    })
}

#[tauri::command]
pub fn create_first_admin(
    state: State<'_, AppState>,
    name: String,
    pin: String,
) -> Result<User, String> {
    state
        .db
        .lock()
        .map_err(err)?
        .create_first_admin(&name, &pin)
}

#[tauri::command]
pub fn add_user(
    state: State<'_, AppState>,
    admin_id: String,
    admin_pin: String,
    name: String,
    pin: String,
    role: Role,
) -> Result<User, String> {
    state
        .db
        .lock()
        .map_err(err)?
        .add_user(&admin_id, &admin_pin, &name, &pin, role)
}

#[tauri::command]
pub fn verify_pin(
    state: State<'_, AppState>,
    user_id: String,
    pin: String,
) -> Result<User, String> {
    state.db.lock().map_err(err)?.verify_pin(&user_id, &pin)
}

#[tauri::command]
pub fn open_shift(
    state: State<'_, AppState>,
    cashier_id: String,
    pin: String,
    counted: i64,
    reason: Option<String>,
) -> Result<Shift, String> {
    state
        .db
        .lock()
        .map_err(err)?
        .open_shift(&cashier_id, &pin, counted, reason.as_deref())
}

#[tauri::command]
pub fn shift_summary(state: State<'_, AppState>, shift_id: String) -> Result<ShiftSummary, String> {
    state.db.lock().map_err(err)?.shift_summary(&shift_id)
}

#[tauri::command]
pub fn add_cash_movement(
    state: State<'_, AppState>,
    shift_id: String,
    direction: String,
    amount: i64,
    reason: String,
) -> Result<(), String> {
    state
        .db
        .lock()
        .map_err(err)?
        .add_cash_movement(&shift_id, &direction, amount, &reason)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Approver {
    user_id: String,
    pin: String,
}

#[tauri::command]
pub fn close_shift(
    state: State<'_, AppState>,
    shift_id: String,
    notes: BTreeMap<String, i64>,
    left_in_drawer: i64,
    reason: Option<String>,
    approver: Option<Approver>,
) -> Result<ClosedShift, String> {
    let approver = approver
        .as_ref()
        .map(|a| (a.user_id.as_str(), a.pin.as_str()));
    state.db.lock().map_err(err)?.close_shift(
        &shift_id,
        &notes,
        left_in_drawer,
        reason.as_deref(),
        approver,
    )
}

// ---- Kirim ke server (sync.rs) ----

use crate::sync::{DataReset, Outbox, Pairing, RemoteUser, SyncSettings, Synced};

#[tauri::command]
pub fn sync_settings(state: State<'_, AppState>) -> Result<SyncSettings, String> {
    state.db.lock().map_err(err)?.sync_settings()
}

#[tauri::command]
pub fn set_sync_settings(
    state: State<'_, AppState>,
    admin_id: String,
    admin_pin: String,
    server_url: String,
    device_key: String,
) -> Result<(), String> {
    let settings = SyncSettings {
        server_url,
        device_key,
    };
    state
        .db
        .lock()
        .map_err(err)?
        .set_sync_settings(&admin_id, &admin_pin, &settings)
}

#[tauri::command]
pub fn sync_outbox(state: State<'_, AppState>) -> Result<Outbox, String> {
    state.db.lock().map_err(err)?.outbox()
}

#[tauri::command]
pub fn mark_synced(state: State<'_, AppState>, synced: Synced) -> Result<i64, String> {
    let mut db = state.db.lock().map_err(err)?;
    db.mark_synced(&synced, &chrono::Local::now().to_rfc3339())?;
    db.pending_count()
}

/// Mengganti salinan barang dengan data dari server.
#[tauri::command]
pub fn replace_catalog(state: State<'_, AppState>, products: Vec<Value>) -> Result<(), String> {
    if products.is_empty() {
        return Ok(());
    }
    state
        .db
        .lock()
        .map_err(err)?
        .replace_catalog(&products, &chrono::Local::now().to_rfc3339())
        .map_err(err)
}

/// PC baru: simpan alamat, kunci, nomor PC, dan akun dari server (kode 6 angka).
#[tauri::command]
pub fn apply_pairing(state: State<'_, AppState>, pairing: Pairing) -> Result<(), String> {
    state.db.lock().map_err(err)?.apply_pairing(&pairing)
}

/// Menyalin akun kasir/admin terbaru dari server. Mengembalikan banyak akun yang berubah.
#[tauri::command]
pub fn merge_users(state: State<'_, AppState>, users: Vec<RemoteUser>) -> Result<usize, String> {
    state.db.lock().map_err(err)?.merge_users(&users)
}

/// Server sudah menghapus data percobaan: hapus juga penjualan, shift, dan kas
/// percobaan di PC ini. Mengembalikan banyak baris yang dihapus (0 = tidak ada).
#[tauri::command]
pub fn apply_data_reset(state: State<'_, AppState>, reset: DataReset) -> Result<usize, String> {
    state.db.lock().map_err(err)?.apply_data_reset(&reset)
}
