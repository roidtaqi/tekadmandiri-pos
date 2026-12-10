//! Perintah yang dipanggil dari tampilan React (src/backend/tauri.ts).

use serde_json::Value;
use std::sync::Mutex;
use tauri::State;

use crate::db::{Db, StoreInfo};
use crate::escpos::{self, ReceiptLine};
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
pub fn seed_sample_catalog(state: State<'_, AppState>, products: Vec<Value>) -> Result<bool, String> {
    let mut db = state.db.lock().map_err(err)?;
    if !db.load_catalog().map_err(err)?.is_empty() {
        return Ok(false);
    }
    db.replace_catalog(&products, &chrono::Local::now().to_rfc3339()).map_err(err)?;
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
pub fn print_receipt(state: State<'_, AppState>, lines: Vec<ReceiptLine>, open_drawer: bool) -> Result<(), String> {
    let config = state.db.lock().map_err(err)?.printer().map_err(err)?;
    printer::send(&config, &escpos::encode(&lines, open_drawer))
}

#[tauri::command]
pub fn pending_sales(state: State<'_, AppState>) -> Result<i64, String> {
    state.db.lock().map_err(err)?.pending_sales().map_err(err)
}
