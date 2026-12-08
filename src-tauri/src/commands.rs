use std::collections::BTreeMap;

use serde::Serialize;
use tauri::State;

use crate::{db, error::AppResult, settings, AppState};

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<BTreeMap<String, String>> {
    settings::get_all(&*state.db.conn()?, &state.default_download_dir)
}

#[tauri::command]
pub fn set_setting(state: State<'_, AppState>, key: String, value: String) -> AppResult<()> {
    settings::set(&*state.db.conn()?, &key, &value)
}

#[derive(Serialize)]
pub struct DbInfo {
    path: String,
    schema_version: i64,
}

#[tauri::command]
pub fn db_info(state: State<'_, AppState>) -> AppResult<DbInfo> {
    Ok(DbInfo {
        path: state.db.path.display().to_string(),
        schema_version: db::schema_version(&*state.db.conn()?)?,
    })
}

// ---------------------------------------------------------------- catalogue

use tauri::{AppHandle, Emitter};

use crate::catalog::{query, sync};

/// Run a sync now. Errors with "sync already running" if one is in flight.
pub async fn run_sync(app: &AppHandle, state: &AppState) -> AppResult<sync::SyncReport> {
    let _guard = state
        .sync_lock
        .try_lock()
        .map_err(|_| crate::error::AppError::Invalid("sync already running".into()))?;
    let cfg = settings::get_all(&*state.db.conn()?, &state.default_download_dir)?;
    let base = cfg[settings::SERVER_BASE_URL].clone();
    let root = cfg[settings::CATALOG_ROOT].clone();
    let emitter = app.clone();
    let progress = move |p: sync::Progress| {
        let _ = emitter.emit("sync://progress", p);
    };
    let report = sync::run(state.db.pool.clone(), base, root, &progress).await?;
    let _ = app.emit("catalog://updated", &report);
    Ok(report)
}

#[tauri::command]
pub async fn sync_catalog(app: AppHandle, state: State<'_, AppState>) -> AppResult<sync::SyncReport> {
    run_sync(&app, &state).await
}

#[tauri::command]
pub fn catalog_status(state: State<'_, AppState>) -> AppResult<query::CatalogStatus> {
    query::status(&*state.db.conn()?, state.sync_lock.try_lock().is_err())
}

#[tauri::command]
pub fn list_games(
    state: State<'_, AppState>,
    query: Option<String>,
    sort: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
) -> AppResult<query::GamePage> {
    let conn = state.db.conn()?;
    let cfg = settings::get_all(&*conn, &state.default_download_dir)?;
    query::list_games(
        &*conn,
        &cfg[settings::SERVER_BASE_URL],
        query.as_deref(),
        sort.as_deref().unwrap_or("name"),
        limit.unwrap_or(60),
        offset.unwrap_or(0),
    )
}

#[tauri::command]
pub fn get_game(state: State<'_, AppState>, id: i64) -> AppResult<query::GameDetail> {
    let conn = state.db.conn()?;
    let cfg = settings::get_all(&*conn, &state.default_download_dir)?;
    query::get_game(&*conn, &cfg[settings::SERVER_BASE_URL], id)
}

// ---------------------------------------------------------------- downloads

use crate::download::{manager::Plan, store::DownloadInfo};

#[tauri::command]
pub fn list_downloads(state: State<'_, AppState>) -> AppResult<Vec<DownloadInfo>> {
    state.downloads.list()
}

#[tauri::command]
pub fn download_plan(state: State<'_, AppState>, release_id: i64, dest_dir: Option<String>) -> AppResult<Plan> {
    state.downloads.plan(release_id, dest_dir)
}

#[tauri::command]
pub fn start_download(state: State<'_, AppState>, release_id: i64, dest_dir: Option<String>) -> AppResult<DownloadInfo> {
    state.downloads.start(release_id, dest_dir)
}

#[tauri::command]
pub fn pause_download(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.downloads.pause(id)
}

#[tauri::command]
pub fn resume_download(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.downloads.resume(id)
}

#[tauri::command]
pub async fn cancel_download(state: State<'_, AppState>, id: i64, delete_files: bool) -> AppResult<()> {
    state.downloads.cancel(id, delete_files).await
}

#[tauri::command]
pub fn remove_download(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.downloads.remove(id)
}

#[tauri::command]
pub fn open_download_folder(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let dir = state.downloads.folder(id)?;
    if !dir.exists() {
        return Err(crate::error::AppError::Invalid(format!("folder not found: {}", dir.display())));
    }
    app.opener()
        .open_path(dir.display().to_string(), None::<&str>)
        .map_err(|e| crate::error::AppError::Invalid(format!("cannot open folder: {e}")))
}
