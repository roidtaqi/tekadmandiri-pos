mod commands;
mod db;
mod escpos;
mod printer;

use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = db::Db::open(&dir.join("kasir.db"))?;
            app.manage(commands::AppState { db: Mutex::new(db) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_catalog,
            commands::seed_sample_catalog,
            commands::get_store,
            commands::save_sale,
            commands::print_receipt,
            commands::pending_sales,
        ])
        .run(tauri::generate_context!())
        .expect("aplikasi kasir gagal dijalankan");
}
