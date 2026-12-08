pub mod catalog;
mod commands;
pub mod db;
pub mod download;
pub mod enrich;
pub mod error;
pub mod h5ai;
pub mod settings;

use tauri::Manager;

pub struct AppState {
    pub db: db::Db,
    pub default_download_dir: String,
    pub sync_lock: tokio::sync::Mutex<()>,
    pub downloads: std::sync::Arc<download::manager::Manager>,
    pub enricher: std::sync::Arc<enrich::worker::Enricher>,
}

fn enrich_emitter(app: tauri::AppHandle) -> enrich::worker::Emit {
    use enrich::worker::Event;
    use tauri::Emitter;
    std::sync::Arc::new(move |ev| {
        let _ = match ev {
            Event::Progress(p) => app.emit("enrich://progress", p),
            Event::Updated(ids) => app.emit("enrich://updated", serde_json::json!({ "game_ids": ids })),
            Event::Finished(s) => app.emit("enrich://finished", s),
        };
    })
}

/// Forward download events to the UI (and a desktop notification on completion).
fn download_emitter(app: tauri::AppHandle) -> download::manager::Emit {
    use download::manager::Event;
    use tauri::Emitter;
    use tauri_plugin_notification::NotificationExt;
    std::sync::Arc::new(move |ev| match ev {
        Event::Progress(p) => {
            let _ = app.emit("download://progress", p);
        }
        Event::Changed(c) => {
            let _ = app.emit("download://changed", c);
        }
        Event::Completed { title, .. } => {
            let _ = app.notification().builder().title("Download complete").body(format!("{title} is ready to install")).show();
        }
    })
}

/// Sync on startup when the catalogue is older than the configured interval.
fn auto_sync(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let due = (|| -> error::AppResult<bool> {
            let conn = state.db.conn()?;
            let cfg = settings::get_all(&*conn, &state.default_download_dir)?;
            let hours: i64 = cfg[settings::SYNC_INTERVAL_HOURS].parse().unwrap_or(6);
            let last: i64 = db::meta_get(&*conn, catalog::sync::META_LAST_SYNC)?.and_then(|v| v.parse().ok()).unwrap_or(0);
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
            Ok(now - last > hours * 3_600_000)
        })();
        match due {
            Ok(true) => {
                if let Err(e) = commands::run_sync(&app, &state).await {
                    eprintln!("auto sync failed: {e}");
                }
            }
            Ok(false) => {}
            Err(e) => eprintln!("auto sync check failed: {e}"),
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let paths = app.path();
            let db_path = paths.app_data_dir()?.join("ixgame.sqlite3");
            let default_download_dir = paths
                .download_dir()
                .or_else(|_| paths.home_dir())?
                .join("IXgame")
                .display()
                .to_string();
            let db = db::Db::open(&db_path)?;
            let downloads = download::manager::Manager::new(
                db.pool.clone(),
                default_download_dir.clone(),
                download_emitter(app.handle().clone()),
            )?;
            tauri::async_runtime::spawn(downloads.clone().run_worker());
            let enricher = enrich::worker::Enricher::new(
                db.pool.clone(),
                default_download_dir.clone(),
                enrich_emitter(app.handle().clone()),
            );
            tauri::async_runtime::spawn(enricher.clone().run_worker());
            enricher.wake(); // pick up anything pending from last run
            app.manage(AppState { db, default_download_dir, sync_lock: Default::default(), downloads, enricher });
            auto_sync(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::set_setting,
            commands::db_info,
            commands::sync_catalog,
            commands::catalog_status,
            commands::list_games,
            commands::get_game,
            commands::list_downloads,
            commands::download_plan,
            commands::start_download,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::remove_download,
            commands::open_download_folder,
            commands::enrich_status,
            commands::enrich_now,
            commands::retry_enrichment,
            commands::search_metadata,
            commands::set_metadata_match,
            commands::list_genres,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
