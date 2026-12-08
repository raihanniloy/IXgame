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
    settings::set(&*state.db.conn()?, &key, &value)?;
    if key == settings::RAWG_API_KEY || key == settings::METADATA_SOURCE {
        state.enricher.wake();
    }
    Ok(())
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
    let result = sync::run(state.db.pool.clone(), base, root, &progress).await;
    {
        let conn = state.db.conn()?;
        db::meta_set(&*conn, sync::META_LAST_ATTEMPT, &crate::download::store::now_ms().to_string())?;
        let err = result.as_ref().err().map(|e| e.to_string()).unwrap_or_default();
        db::meta_set(&*conn, sync::META_LAST_ERROR, &err)?;
    }
    match result {
        Ok(report) => {
            let _ = app.emit("catalog://updated", &report);
            state.enricher.wake();
            Ok(report)
        }
        Err(e) => {
            let _ = app.emit("sync://failed", serde_json::json!({ "error": e.to_string() }));
            Err(e)
        }
    }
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
    genre: Option<String>,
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
        genre.as_deref(),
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

/// Free bytes on the volume holding `path` (default: the configured download dir).
#[tauri::command]
pub fn disk_free(state: State<'_, AppState>, path: Option<String>) -> AppResult<Option<u64>> {
    let dir = match path.filter(|p| !p.trim().is_empty()) {
        Some(p) => p,
        None => settings::get_all(&*state.db.conn()?, &state.default_download_dir)?
            .get(settings::DOWNLOAD_DIR)
            .cloned()
            .unwrap_or_else(|| state.default_download_dir.clone()),
    };
    Ok(crate::download::manager::free_space(std::path::Path::new(&dir)))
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

// ---------------------------------------------------------------- metadata (RAWG)

use crate::enrich::{source::Candidate, worker::{self as enrich_worker, EnrichStatus}};

#[tauri::command]
pub fn enrich_status(state: State<'_, AppState>) -> AppResult<EnrichStatus> {
    state.enricher.status()
}

#[tauri::command]
pub fn enrich_now(state: State<'_, AppState>) -> AppResult<()> {
    state.enricher.wake();
    Ok(())
}

#[tauri::command]
pub fn retry_enrichment(state: State<'_, AppState>, include_not_found: bool, all: Option<bool>) -> AppResult<()> {
    enrich_worker::retry(&*state.db.conn()?, include_not_found, all.unwrap_or(false))?;
    state.enricher.wake();
    Ok(())
}

#[tauri::command]
pub async fn search_metadata(state: State<'_, AppState>, query: String) -> AppResult<Vec<Candidate>> {
    state.enricher.search(&query).await
}

#[tauri::command]
pub async fn set_metadata_match(state: State<'_, AppState>, game_id: i64, source_id: Option<i64>) -> AppResult<()> {
    state.enricher.set_match(game_id, source_id).await
}

#[tauri::command]
pub fn list_genres(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    query::list_genres(&*state.db.conn()?)
}

// ---------------------------------------------------------------- app / storage

#[tauri::command]
pub fn image_cache_info(state: State<'_, AppState>) -> crate::imgcache::CacheInfo {
    state.images.info()
}

#[tauri::command]
pub fn clear_image_cache(state: State<'_, AppState>) -> AppResult<()> {
    Ok(state.images.clear()?)
}

#[derive(Serialize)]
pub struct AppInfo {
    version: String,
    data_dir: String,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: state.db.path.parent().map(|p| p.display().to_string()).unwrap_or_default(),
    }
}

// ------------------------------------------------------------------ library

use crate::library::{self, PlayEntryInput, UserGame, UserGameItem};

#[tauri::command]
pub fn get_user_game(state: State<'_, AppState>, game_id: i64) -> AppResult<Option<UserGame>> {
    library::get(&*state.db.conn()?, game_id)
}

#[tauri::command]
pub fn set_library(state: State<'_, AppState>, game_id: i64, value: bool) -> AppResult<UserGame> {
    library::set_library(&*state.db.conn()?, game_id, value)
}

#[tauri::command]
pub fn set_favorite(state: State<'_, AppState>, game_id: i64, value: bool) -> AppResult<UserGame> {
    library::set_favorite(&*state.db.conn()?, game_id, value)
}

#[tauri::command]
pub fn set_play_entry(state: State<'_, AppState>, entry: PlayEntryInput) -> AppResult<UserGame> {
    library::set_play_entry(&*state.db.conn()?, &entry)
}

#[tauri::command]
pub fn remove_play_entry(state: State<'_, AppState>, game_id: i64) -> AppResult<()> {
    library::remove_play_entry(&*state.db.conn()?, game_id)
}

#[tauri::command]
pub fn list_user_games(state: State<'_, AppState>, filter: String) -> AppResult<Vec<UserGameItem>> {
    let conn = state.db.conn()?;
    let cfg = settings::get_all(&*conn, &state.default_download_dir)?;
    library::list(&*conn, &cfg[settings::SERVER_BASE_URL], &filter)
}
