// FangCode · Tauri 2 桌面外壳
// 前端走 WebView2（dist 静态产物）；桌面核心 fangcode-core 提供 SQLite 账本与 DPAPI 密钥保管。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use fangcode_core::Core;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

struct AppState {
    core: Mutex<Option<Core>>,
}

fn db_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d.join("fangcode.db"))
}

fn with_core<T>(app: &tauri::AppHandle, st: &tauri::State<'_, AppState>, f: impl FnOnce(&Core) -> Result<T, String>) -> Result<T, String> {
    let mut guard = st.core.lock().map_err(|e| e.to_string())?;
    if guard.is_none() {
        let db = db_path(app)?;
        *guard = Some(Core::open(&db)?);
    }
    let core = guard.as_ref().unwrap();
    f(core)
}

fn sanitize(name: &str) -> String {
    let s: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    if s.is_empty() { "store".to_string() } else { s }
}

#[tauri::command]
fn app_info(app: tauri::AppHandle) -> serde_json::Value {
    let db = db_path(&app).map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    serde_json::json!({
        "name": "FangCode",
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "shell": "tauri2",
        "core": "fangcode-core",
        "db": db,
        "dpapi": cfg!(windows)
    })
}

#[tauri::command]
fn store_read(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let p = d.join(format!("{}.json", sanitize(&name)));
    if !p.exists() { return Ok(None); }
    fs::read_to_string(p).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
fn store_write(app: tauri::AppHandle, name: String, data: String) -> Result<(), String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    fs::write(d.join(format!("{}.json", sanitize(&name))), data).map_err(|e| e.to_string())
}

// ---------- kv ----------
#[tauri::command]
fn kv_get(app: tauri::AppHandle, st: tauri::State<'_, AppState>, key: String) -> Result<Option<String>, String> {
    with_core(&app, &st, |c| c.kv_get(&key))
}
#[tauri::command]
fn kv_set(app: tauri::AppHandle, st: tauri::State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    with_core(&app, &st, |c| c.kv_set(&key, &value))
}

// ---------- 密钥（DPAPI） ----------
#[tauri::command]
fn key_store(app: tauri::AppHandle, st: tauri::State<'_, AppState>, provider: String, key: String) -> Result<(), String> {
    with_core(&app, &st, |c| c.key_store(&provider, &key))
}
#[tauri::command]
fn key_get(app: tauri::AppHandle, st: tauri::State<'_, AppState>, provider: String) -> Result<Option<String>, String> {
    with_core(&app, &st, |c| c.key_get(&provider))
}
#[tauri::command]
fn key_delete(app: tauri::AppHandle, st: tauri::State<'_, AppState>, provider: String) -> Result<(), String> {
    with_core(&app, &st, |c| c.key_delete(&provider))
}
#[tauri::command]
fn key_list(app: tauri::AppHandle, st: tauri::State<'_, AppState>) -> Result<Vec<String>, String> {
    with_core(&app, &st, |c| c.key_list())
}

// ---------- 会话 ----------
#[tauri::command]
fn session_upsert(app: tauri::AppHandle, st: tauri::State<'_, AppState>, id: String, title: String, project: String, updated_at: i64, data: String) -> Result<(), String> {
    with_core(&app, &st, |c| c.session_upsert(&id, &title, &project, updated_at, &data))
}
#[tauri::command]
fn session_list(app: tauri::AppHandle, st: tauri::State<'_, AppState>) -> Result<Vec<serde_json::Value>, String> {
    with_core(&app, &st, |c| c.session_list())
}
#[tauri::command]
fn session_read(app: tauri::AppHandle, st: tauri::State<'_, AppState>, id: String) -> Result<Option<String>, String> {
    with_core(&app, &st, |c| c.session_read(&id))
}
#[tauri::command]
fn session_delete(app: tauri::AppHandle, st: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    with_core(&app, &st, |c| c.session_delete(&id))
}

// ---------- 审计 / 用量 ----------
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn audit_append(app: tauri::AppHandle, st: tauri::State<'_, AppState>, ts: i64, kind: String, actor: String, summary: String, detail: String, model: String, tokens_in: i64, tokens_out: i64, cost: f64) -> Result<(), String> {
    with_core(&app, &st, |c| c.audit_append(ts, &kind, &actor, &summary, &detail, &model, tokens_in, tokens_out, cost))
}
#[tauri::command]
fn audit_list(app: tauri::AppHandle, st: tauri::State<'_, AppState>, limit: i64) -> Result<Vec<serde_json::Value>, String> {
    with_core(&app, &st, |c| c.audit_list(limit))
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn usage_record(app: tauri::AppHandle, st: tauri::State<'_, AppState>, ts: i64, session_id: String, model: String, provider: String, kind: String, tokens_in: i64, tokens_out: i64, cost: f64) -> Result<(), String> {
    with_core(&app, &st, |c| c.usage_record(ts, &session_id, &model, &provider, &kind, tokens_in, tokens_out, cost))
}
#[tauri::command]
fn heatmap_query(app: tauri::AppHandle, st: tauri::State<'_, AppState>) -> Result<serde_json::Value, String> {
    with_core(&app, &st, |c| c.heatmap_query())
}

// ---------- 快照 ----------
#[tauri::command]
fn snapshot_upsert(app: tauri::AppHandle, st: tauri::State<'_, AppState>, id: String, ts: i64, title: String, data: String) -> Result<(), String> {
    with_core(&app, &st, |c| c.snapshot_upsert(&id, ts, &title, &data))
}
#[tauri::command]
fn snapshot_list(app: tauri::AppHandle, st: tauri::State<'_, AppState>) -> Result<Vec<serde_json::Value>, String> {
    with_core(&app, &st, |c| c.snapshot_list())
}
#[tauri::command]
fn snapshot_read(app: tauri::AppHandle, st: tauri::State<'_, AppState>, id: String) -> Result<Option<String>, String> {
    with_core(&app, &st, |c| c.snapshot_read(&id))
}
#[tauri::command]
fn snapshot_delete(app: tauri::AppHandle, st: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    with_core(&app, &st, |c| c.snapshot_delete(&id))
}

// ---------- 整包同步 / 统计 ----------
#[tauri::command]
fn state_sync(app: tauri::AppHandle, st: tauri::State<'_, AppState>, json: String) -> Result<serde_json::Value, String> {
    with_core(&app, &st, |c| c.state_sync(&json))
}
#[tauri::command]
fn db_stats(app: tauri::AppHandle, st: tauri::State<'_, AppState>) -> Result<serde_json::Value, String> {
    with_core(&app, &st, |c| c.stats())
}
#[tauri::command]
fn list_provider_keys(app: tauri::AppHandle, st: tauri::State<'_, AppState>) -> Result<Vec<String>, String> {
    with_core(&app, &st, |c| c.key_list())
}

// ---------- 侧边页 / 本地文件 / 无限画布 ----------
fn mime_of(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif",
        "webp" => "image/webp", "bmp" => "image/bmp", "svg" => "image/svg+xml",
        "ico" => "image/x-icon", "avif" => "image/avif", _ => "application/octet-stream",
    }
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let meta = fs::metadata(&p).map_err(|e| format!("无法读取：{e}"))?;
    if meta.is_dir() { return Err("这是一个目录，不是文件".into()); }
    if meta.len() > 3 * 1024 * 1024 {
        return Err(format!("文件过大（{:.1} MB），文本预览上限 3MB", meta.len() as f64 / 1048576.0));
    }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

#[tauri::command]
fn read_image_file(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let meta = fs::metadata(&p).map_err(|e| format!("无法读取：{e}"))?;
    if meta.len() > 24 * 1024 * 1024 { return Err("图片超过 24MB，无法内嵌预览".into()); }
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    Ok(format!("data:{};base64,{}", mime_of(&ext), fangcode_core::b64_encode(&bytes)))
}

#[tauri::command]
fn stat_path(path: String) -> serde_json::Value {
    let p = PathBuf::from(&path);
    let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
    match fs::metadata(&p) {
        Ok(m) => {
            let modified = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            serde_json::json!({ "exists": true, "is_dir": m.is_dir(), "size": m.len(), "modified": modified, "name": name, "ext": ext })
        }
        Err(_) => serde_json::json!({ "exists": false, "is_dir": false, "size": 0, "modified": 0, "name": name, "ext": ext }),
    }
}

#[tauri::command]
fn open_external(target: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd").args(["/C", "start", "", &target]).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(&target).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(&target).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    #[cfg(target_os = "windows")]
    {
        if p.is_file() {
            // explorer 的 /select 参数要求裸路径（不带外层引号，由 Command 负责转义）
            std::process::Command::new("explorer").arg(format!("/select,{}", p.display())).spawn().map_err(|e| e.to_string())?;
        } else {
            let dir = if p.is_dir() { p } else { p.parent().map(|x| x.to_path_buf()).unwrap_or_else(|| PathBuf::from(".")) };
            std::process::Command::new("explorer").arg(dir).spawn().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg("-R").arg(&p).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = if p.is_dir() { p } else { p.parent().map(|x| x.to_path_buf()).unwrap_or_else(|| PathBuf::from(".")) };
        std::process::Command::new("xdg-open").arg(dir).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
}

#[tauri::command]
fn pick_file() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'FangCode'; $d.Filter = '所有文件 (*.*)|*.*'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }";
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", script])
            .output()
            .map_err(|e| e.to_string())?;
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return Ok(if s.is_empty() { None } else { Some(s) });
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("当前平台暂不支持原生文件选择，直接输入路径即可".into())
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = fangcode_core::cli_set_key(&args) {
        std::process::exit(code);
    }
    tauri::Builder::default()
        .manage(AppState { core: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![
            app_info, store_read, store_write,
            kv_get, kv_set,
            key_store, key_get, key_delete, key_list,
            session_upsert, session_list, session_read, session_delete,
            audit_append, audit_list, usage_record, heatmap_query,
            snapshot_upsert, snapshot_list, snapshot_read, snapshot_delete,
            state_sync, db_stats, list_provider_keys,
            read_text_file, read_image_file, stat_path, open_external, reveal_path, pick_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running FangCode");
}