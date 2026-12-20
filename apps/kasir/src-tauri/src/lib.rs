mod commands;
mod db;
mod devices;
mod escpos;
mod printer;
mod staff;
mod sync;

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
            commands::staff_status,
            commands::create_first_admin,
            commands::add_user,
            commands::verify_pin,
            commands::open_shift,
            commands::shift_summary,
            commands::add_cash_movement,
            commands::close_shift,
            commands::sync_settings,
            commands::set_sync_settings,
            commands::sync_outbox,
            commands::mark_synced,
            commands::replace_catalog,
            commands::apply_pairing,
            commands::merge_users,
            commands::apply_data_reset,
            commands::device_settings,
            commands::save_device_settings,
            commands::list_printers,
            commands::list_ports,
            commands::test_print,
            commands::test_drawer,
        ])
        .run(tauri::generate_context!())
        .expect("aplikasi kasir gagal dijalankan");
}
