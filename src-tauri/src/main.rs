// FangCode · Tauri 2 桌面外壳
// 前端走 WebView2（dist 静态产物）；桌面核心 fangcode-core 提供 SQLite 账本与 DPAPI 密钥保管。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use fangcode_core::Core;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::Manager;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[derive(Default)]
struct VoiceState {
    child: Option<Child>,
    lines: Vec<String>,
    gen: u64,
    active: bool,
    stop_file: Option<PathBuf>,
}

struct AppState {
    core: Mutex<Option<Core>>,
    voice: Arc<Mutex<VoiceState>>,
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
    let data_root = app.path().app_data_dir().ok();
    let data_dir = data_root.as_ref().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let default_agent_dir = data_root.as_ref().map(|p| p.join("agent").to_string_lossy().to_string()).unwrap_or_default();
    let default_prompt_dir = data_root.as_ref().map(|p| p.join("prompts").to_string_lossy().to_string()).unwrap_or_default();
    let default_plugin_dir = data_root.as_ref().map(|p| p.join("plugins").to_string_lossy().to_string()).unwrap_or_default();
    serde_json::json!({
        "name": "FangCode",
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "shell": "tauri2",
        "core": "fangcode-core",
        "db": db,
        "data_dir": data_dir,
        "default_agent_dir": default_agent_dir,
        "default_prompt_dir": default_prompt_dir,
        "default_plugin_dir": default_plugin_dir,
        "dpapi": cfg!(windows)
    })
}

// ---------- 插件目录（.plu） ----------
fn plugins_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = d.join("plugins");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn safe_plugin_file(name: &str) -> Result<String, String> {
    let mut base = name.trim().to_string();
    if base.to_ascii_lowercase().ends_with(".plu") { base.truncate(base.len() - 4); }
    let clean: String = base.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.').collect();
    if clean.is_empty() || clean.starts_with('.') || clean.contains("..") { return Err("插件文件名非法".into()); }
    Ok(format!("{}.plu", clean))
}

#[tauri::command]
fn list_plugin_files(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    let dir = plugins_dir(&app)?;
    let mut out = Vec::new();
    let rd = fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for ent in rd.flatten() {
        let p = ent.path();
        if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("plu")) != Some(true) { continue; }
        if let Ok(text) = fs::read_to_string(&p) {
            let file = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let modified = p.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
            out.push(serde_json::json!({ "file": file, "path": p.to_string_lossy().to_string(), "content": text, "modified": modified }));
        }
    }
    out.sort_by(|a, b| a["file"].as_str().unwrap_or("").cmp(b["file"].as_str().unwrap_or("")));
    Ok(out)
}

#[tauri::command]
fn save_plugin_file(app: tauri::AppHandle, name: String, data: String) -> Result<String, String> {
    let dir = plugins_dir(&app)?;
    let file = safe_plugin_file(&name)?;
    let path = dir.join(file);
    fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn delete_plugin_file(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let dir = plugins_dir(&app)?;
    let file = safe_plugin_file(&name)?;
    let path = dir.join(file);
    if path.exists() { fs::remove_file(path).map_err(|e| e.to_string())?; }
    Ok(())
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

/// 保存用户数据文件：kind=agent 写记忆/缓存，kind=prompt 写提示词；dir 留空则落到应用数据目录默认子目录
#[tauri::command]
fn save_app_file(app: tauri::AppHandle, kind: String, dir: String, name: String, data: String) -> Result<String, String> {
    let custom = dir.trim();
    let base = if custom.is_empty() {
        let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
        d.join(if kind == "prompt" { "prompts" } else { "agent" })
    } else {
        PathBuf::from(custom)
    };
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let target = base.join(format!("{}.json", sanitize(&name)));
    fs::write(&target, data).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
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
fn pick_folder() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'FangCode · 选择工作区文件夹'; $d.ShowNewFolderButton = $false; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }";
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", script])
            .output()
            .map_err(|e| e.to_string())?;
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return Ok(if s.is_empty() { None } else { Some(s) });
    }
    #[cfg(not(target_os = "windows"))]
    {
        let out = std::process::Command::new("zenity").args(["--file-selection", "--directory"]).output().map_err(|e| e.to_string())?;
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Ok(if s.is_empty() { None } else { Some(s) })
    }
}

fn scan_dir(root: &std::path::Path, dir: &std::path::Path, depth: usize, out: &mut Vec<serde_json::Value>, budget: &mut usize) {
    if depth > 7 || out.len() >= 240 || *budget == 0 { return; }
    let rd = match fs::read_dir(dir) { Ok(r) => r, Err(_) => return };
    for ent in rd.flatten() {
        if out.len() >= 240 || *budget == 0 { break; }
        let p = ent.path();
        let name = ent.file_name().to_string_lossy().to_string();
        let lower = name.to_lowercase();
        if ent.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            if matches!(lower.as_str(), "node_modules" | ".git" | "target" | "dist" | "build" | ".next" | "vendor" | "coverage" | "__pycache__" | ".venv" | "venv" | ".idea" | ".cache") { continue; }
            scan_dir(root, &p, depth + 1, out, budget);
        } else if ent.file_type().map(|t| t.is_file()).unwrap_or(false) {
            let meta = match ent.metadata() { Ok(m) => m, Err(_) => continue };
            if meta.len() > 160_000 || meta.len() as usize > *budget { continue; }
            let bytes = match fs::read(&p) { Ok(b) => b, Err(_) => continue };
            if bytes.iter().take(1024).any(|b| *b == 0) { continue; }
            let content = String::from_utf8_lossy(&bytes).to_string();
            let rel = p.strip_prefix(root).unwrap_or(&p).to_string_lossy().replace('\\', "/");
            *budget -= content.len();
            out.push(serde_json::json!({ "path": rel, "content": content }));
        }
    }
}

#[tauri::command]
fn scan_workspace(root: String) -> Result<serde_json::Value, String> {
    let rp = PathBuf::from(&root);
    if !rp.is_dir() { return Err(format!("不是文件夹：{}", root)); }
    let mut files = Vec::new();
    let mut budget: usize = 1_600_000;
    scan_dir(&rp, &rp, 0, &mut files, &mut budget);
    Ok(serde_json::json!({ "root": root, "files": files, "count": files.len(), "truncated": budget == 0 || files.len() >= 240 }))
}

#[tauri::command]
fn write_workspace_file(root: String, path: String, content: String) -> Result<String, String> {
    use std::path::Component;
    let rel = std::path::Path::new(&path);
    if rel.is_absolute() { return Err("禁止写入绝对路径".into()); }
    for c in rel.components() {
        if matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)) { return Err("路径越出工作区".into()); }
    }
    let full = PathBuf::from(&root).join(rel);
    if let Some(parent) = full.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    fs::write(&full, content).map_err(|e| e.to_string())?;
    Ok(full.to_string_lossy().to_string())
}

/// 写入二进制文件（生图结果等）：data_base64 为去掉 data: 前缀的纯 base64
#[tauri::command]
fn write_workspace_binary(root: String, path: String, data_base64: String) -> Result<String, String> {
    use std::path::Component;
    let rel = std::path::Path::new(&path);
    if rel.is_absolute() { return Err("禁止写入绝对路径".into()); }
    for c in rel.components() {
        if matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)) { return Err("路径越出工作区".into()); }
    }
    if data_base64.len() > 96 * 1024 * 1024 { return Err("图片过大（超过 72MB）".into()); }
    let bytes = fangcode_core::b64_decode(&data_base64).map_err(|e| format!("图片数据解码失败：{}", e))?;
    let full = PathBuf::from(&root).join(rel);
    if let Some(parent) = full.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    fs::write(&full, bytes).map_err(|e| e.to_string())?;
    Ok(full.to_string_lossy().to_string())
}

const SHELL_ALLOW: &[&str] = &[
    "node", "npm", "npx", "pnpm", "yarn", "git", "cargo", "rustc", "python", "python3", "pip", "pip3",
    "tsc", "vite", "dir", "ls", "type", "cat", "echo", "pwd", "where", "whoami", "ver", "tasklist", "ipconfig",
    "gh", "cloudflare", "wrangler", "vercel", "netlify", "supabase", "docker",
];

#[tauri::command]
fn run_shell(cmd: String, cwd: Option<String>, env: Option<Vec<String>>) -> Result<serde_json::Value, String> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() { return Err("命令为空".into()); }
    let first = trimmed.split_whitespace().next().unwrap_or("").to_lowercase();
    let base = first.trim_end_matches(".exe").trim_end_matches(".cmd").trim_end_matches(".bat");
    if !SHELL_ALLOW.contains(&base) {
        return Err(format!("命令不在白名单：{}。允许：{}", first, SHELL_ALLOW.join("、")));
    }
    let workdir = cwd.filter(|d| !d.trim().is_empty()).map(PathBuf::from).unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let mut command;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command = std::process::Command::new("powershell");
        command.args(["-NoProfile", "-NonInteractive", "-Command", trimmed]);
        command.creation_flags(0x08000000);
    }
    #[cfg(not(target_os = "windows"))]
    {
        command = std::process::Command::new("sh");
        command.args(["-c", trimmed]);
    }
    if let Some(vars) = env { for kv in vars { if let Some((k, v)) = kv.split_once('=') { command.env(k.trim(), v); } } }
    command.current_dir(&workdir).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let child = command.spawn().map_err(|e| e.to_string())?;
    // 不设命令超时：编译、安装、长任务由用户随时停止，避免中途被客户端硬杀
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let clip = |b: &[u8]| -> String {
        let s = String::from_utf8_lossy(b).to_string();
        if s.chars().count() > 30000 { s.chars().take(30000).collect::<String>() + "\n…（输出过长，建议重定向到文件后分段读取）" } else { s }
    };
    Ok(serde_json::json!({
        "code": out.status.code().unwrap_or(-1),
        "stdout": clip(&out.stdout),
        "stderr": clip(&out.stderr),
        "cwd": workdir.to_string_lossy().to_string(),
    }))
}

#[tauri::command]
fn terminal_exec(cmd: String, cwd: Option<String>) -> Result<serde_json::Value, String> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() { return Err("命令为空".into()); }
    let workdir = cwd.filter(|d| !d.trim().is_empty()).map(PathBuf::from).unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let mut command;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command = std::process::Command::new("powershell");
        command.args(["-NoProfile", "-NonInteractive", "-Command", &format!("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; {}", trimmed)]);
        command.creation_flags(0x08000000);
    }
    #[cfg(not(target_os = "windows"))]
    {
        command = std::process::Command::new("sh");
        command.args(["-lc", trimmed]);
    }
    command.current_dir(&workdir).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let out = command.output().map_err(|e| e.to_string())?;
    let clip = |b: &[u8]| -> String {
        let s = String::from_utf8_lossy(b).to_string();
        if s.chars().count() > 120000 { s.chars().take(120000).collect::<String>() + "\n…（输出过长已截断）" } else { s }
    };
    Ok(serde_json::json!({
        "code": out.status.code().unwrap_or(-1),
        "stdout": clip(&out.stdout),
        "stderr": clip(&out.stderr),
        "cwd": workdir.to_string_lossy().to_string(),
    }))
}

#[tauri::command]
fn terminal_cd(cwd: Option<String>, target: String) -> Result<String, String> {
    let base = cwd.filter(|d| !d.trim().is_empty()).map(PathBuf::from).unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let t = target.trim().trim_matches('"').trim_matches('\'');
    if t.is_empty() || t == "~" {
        let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).map_err(|_| "找不到用户目录".to_string())?;
        return Ok(home);
    }
    let p = PathBuf::from(t);
    let next = if p.is_absolute() { p } else { base.join(p) };
    let canon = std::fs::canonicalize(&next).map_err(|e| format!("无法进入目录：{}", e))?;
    if !canon.is_dir() { return Err("目标不是文件夹".into()); }
    let s = canon.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    { return Ok(s.trim_start_matches(r"\\?\").to_string()); }
    #[cfg(not(target_os = "windows"))]
    { Ok(s) }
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

/// 导出对话记录：弹出「另存为」对话框，把 JSON 文本写到用户选择的位置
#[tauri::command]
fn save_export_file(name: String, data: String) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let safe: String = name
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ') || ('\u{4e00}'..='\u{9fff}').contains(c))
            .collect();
        let default = if safe.trim().is_empty() { "FangCode-chat-export.json".to_string() } else { safe.trim().to_string() };
        let escaped = default.replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.SaveFileDialog; $d.Title = '导出 FangCode 对话记录'; $d.Filter = 'FangCode 对话备份 (*.json)|*.json|所有文件 (*.*)|*.*'; $d.FileName = '{}'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ [Console]::Out.Write($d.FileName) }}",
            escaped
        );
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", &script])
            .output()
            .map_err(|e| e.to_string())?;
        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if path.is_empty() { return Ok(None); }
        fs::write(&path, data).map_err(|e| e.to_string())?;
        return Ok(Some(path));
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (name, data);
        Err("当前平台暂不支持原生保存对话框".into())
    }
}

fn engines_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() { return dir.join("engines"); }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")).join("engines")
}

fn safe_engine_id(id: &str) -> Result<String, String> {
    let clean: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    if clean.is_empty() { return Err("引擎 id 非法".into()); }
    Ok(clean)
}

#[tauri::command]
fn save_engine_file(id: String, json: String) -> Result<String, String> {
    let sid = safe_engine_id(&id)?;
    let dir = engines_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}.eng", sid));
    std::fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn list_engine_files() -> Result<Vec<String>, String> {
    let dir = engines_dir();
    if !dir.exists() { return Ok(vec![]); }
    let mut out = Vec::new();
    let rd = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for ent in rd.flatten() {
        let p = ent.path();
        if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("eng")) != Some(true) { continue; }
        if let Ok(text) = std::fs::read_to_string(&p) { out.push(text); }
    }
    Ok(out)
}

#[tauri::command]
fn delete_engine_file(id: String) -> Result<(), String> {
    let sid = safe_engine_id(&id)?;
    let path = engines_dir().join(format!("{}.eng", sid));
    if path.exists() { std::fs::remove_file(path).map_err(|e| e.to_string())?; }
    Ok(())
}

const BUILTIN_SKILL_FILES: &[(&str, &[(&str, &[u8])])] = &[
    ("dance", &[
        ("SKILL.md", include_bytes!("../../assets/skills/dance/SKILL.md")),
        ("references/direction.md", include_bytes!("../../assets/skills/dance/references/direction.md")),
        ("references/effects.md", include_bytes!("../../assets/skills/dance/references/effects.md")),
        ("references/iphone.md", include_bytes!("../../assets/skills/dance/references/iphone.md")),
        ("scripts/default_bgm.py", include_bytes!("../../assets/skills/dance/scripts/default_bgm.py")),
        ("scripts/cues.py", include_bytes!("../../assets/skills/dance/scripts/cues.py")),
        ("scripts/seams.py", include_bytes!("../../assets/skills/dance/scripts/seams.py")),
        ("assets/fearless-funk-slowed.mp3", include_bytes!("../../assets/skills/dance/assets/fearless-funk-slowed.mp3")),
    ]),
    ("sound", &[
        ("SKILL.md", include_bytes!("../../assets/skills/sound/SKILL.md")),
        ("scripts/sfx.py", include_bytes!("../../assets/skills/sound/scripts/sfx.py")),
        ("scripts/clash_freesound.py", include_bytes!("../../assets/skills/sound/scripts/clash_freesound.py")),
        ("references/local-setup.md", include_bytes!("../../assets/skills/sound/references/local-setup.md")),
    ]),
    ("live", &[
        ("SKILL.md", include_bytes!("../../assets/skills/live/SKILL.md")),
        ("README.md", include_bytes!("../../assets/skills/live/README.md")),
        ("references/layer-planning.md", include_bytes!("../../assets/skills/live/references/layer-planning.md")),
        ("references/motion-recipes.md", include_bytes!("../../assets/skills/live/references/motion-recipes.md")),
        ("references/custom-passes.md", include_bytes!("../../assets/skills/live/references/custom-passes.md")),
        ("references/image-api.md", include_bytes!("../../assets/skills/live/references/image-api.md")),
        ("scripts/nb3.py", include_bytes!("../../assets/skills/live/scripts/nb3.py")),
        ("scripts/prepare.py", include_bytes!("../../assets/skills/live/scripts/prepare.py")),
        ("scripts/gen_layers.py", include_bytes!("../../assets/skills/live/scripts/gen_layers.py")),
        ("scripts/align.py", include_bytes!("../../assets/skills/live/scripts/align.py")),
        ("scripts/motion.py", include_bytes!("../../assets/skills/live/scripts/motion.py")),
        ("scripts/render.py", include_bytes!("../../assets/skills/live/scripts/render.py")),
        ("scripts/check_image.py", include_bytes!("../../assets/skills/live/scripts/check_image.py")),
        ("setup.sh", include_bytes!("../../assets/skills/live/setup.sh")),
    ]),
    ("spotlight", &[
        ("SKILL.md", include_bytes!("../../assets/skills/spotlight/SKILL.md")),
        ("scripts/render_light_spotlight.py", include_bytes!("../../assets/skills/spotlight/scripts/render_light_spotlight.py")),
        ("assets/light_spotlight_template.html", include_bytes!("../../assets/skills/spotlight/assets/light_spotlight_template.html")),
    ]),
];

/// 把内置技能（dance / sound / live / spotlight）的脚本、参考文档与默认资源释放到 <项目>/.fangcode/skills/<skill>/
#[tauri::command]
fn extract_builtin_skill(skill: String, root: String) -> Result<serde_json::Value, String> {
    let files = BUILTIN_SKILL_FILES.iter().find(|(id, _)| *id == skill).map(|(_, f)| *f)
        .ok_or_else(|| format!("未知内置技能：{}（可用：dance、sound、live、spotlight）", skill))?;
    let base = PathBuf::from(&root);
    if !base.is_dir() { return Err(format!("项目文件夹不存在：{}", root)); }
    let dest = base.join(".fangcode").join("skills").join(&skill);
    fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    for (rel, bytes) in files {
        let full = dest.join(rel);
        if let Some(parent) = full.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        fs::write(&full, bytes).map_err(|e| e.to_string())?;
    }
    let names: Vec<&str> = files.iter().map(|(rel, _)| *rel).collect();
    Ok(serde_json::json!({ "dir": dest.to_string_lossy(), "count": names.len(), "files": names }))
}

// ---------- 窗口全屏（F11 状态）与退出 ----------
#[tauri::command]
fn set_fullscreen(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or_else(|| "主窗口不存在".to_string())?;
    w.set_fullscreen(on).map_err(|e| e.to_string())
}

#[tauri::command]
fn is_fullscreen(app: tauri::AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_fullscreen().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

// ---------- Git 可视化提交树（结构化 DAG + 泳道布局） ----------
fn git_out(repo: &str, args: &[&str]) -> Result<std::process::Output, String> {
    let dir = PathBuf::from(repo);
    if !dir.is_dir() { return Err(format!("目录不存在：{}", repo)); }
    std::process::Command::new("git")
        .arg("-C").arg(&dir).args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output().map_err(|e| format!("git 启动失败：{e}"))
}

#[tauri::command]
fn git_graph(repo: String, limit: Option<u32>) -> Result<serde_json::Value, String> {
    let maxn = limit.unwrap_or(240).clamp(1, 1000);
    let n = format!("-n{}", maxn);
    let fmt = "--pretty=format:%H%x1f%P%x1f%an%x1f%at%x1f%s%x1f%D%x1e";
    let out = git_out(&repo, &["log", &n, "--date-order", fmt])?;
    let branch_out = git_out(&repo, &["branch", "--show-current"]).ok();
    let branch = branch_out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    if !out.status.success() {
        return Ok(serde_json::json!({ "ok": false, "error": String::from_utf8_lossy(&out.stderr).trim(), "commits": [], "edges": [], "branch": branch }));
    }
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let mut raw: Vec<(String, Vec<String>, String, i64, String, String)> = Vec::new();
    for rec in text.split('\u{1e}') {
        let rec = rec.trim_start_matches(['\n', '\r']);
        if rec.trim().is_empty() { continue; }
        let f: Vec<&str> = rec.split('\u{1f}').collect();
        if f.len() < 6 { continue; }
        let parents: Vec<String> = f[1].split_whitespace().map(|x| x.to_string()).collect();
        raw.push((f[0].to_string(), parents, f[2].to_string(), f[3].parse::<i64>().unwrap_or(0), f[4].to_string(), f[5].to_string()));
    }
    let mut active: Vec<Option<String>> = Vec::new();
    let mut lane_of: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut commits: Vec<serde_json::Value> = Vec::new();
    let mut edges: Vec<serde_json::Value> = Vec::new();
    let mut row = 0usize;
    for (hash, parents, author, time, subject, refs) in raw.iter() {
        let lane_idx = if let Some(l) = active.iter().position(|x| x.as_deref() == Some(hash.as_str())) {
            l
        } else if let Some(l) = active.iter().position(|x| x.is_none()) {
            active[l] = Some(hash.clone()); l
        } else { active.push(Some(hash.clone())); active.len() - 1 };
        lane_of.insert(hash.clone(), lane_idx);
        for (pi, par) in parents.iter().enumerate() {
            let pl = if let Some(existing) = active.iter().position(|x| x.as_deref() == Some(par.as_str())) {
                if pi == 0 && existing != lane_idx { active[lane_idx] = None; }
                existing
            } else if pi == 0 {
                active[lane_idx] = Some(par.clone()); lane_idx
            } else if let Some(free) = active.iter().position(|x| x.is_none()) {
                active[free] = Some(par.clone()); free
            } else { active.push(Some(par.clone())); active.len() - 1 };
            if pi == 0 && active[lane_idx].as_deref() != Some(par.as_str()) { active[lane_idx] = None; }
            edges.push(serde_json::json!({ "from": hash, "to": par, "fromLane": lane_idx, "toLane": pl, "fromRow": row, "color": lane_idx % 8 }));
        }
        if parents.is_empty() { active[lane_idx] = None; }
        commits.push(serde_json::json!({
            "hash": hash, "short": &hash[..hash.len().min(7)], "author": author, "time": time,
            "subject": subject, "refs": refs, "lane": lane_idx, "row": row, "parents": parents
        }));
        row += 1;
    }
    let st = git_out(&repo, &["status", "--porcelain"]).ok();
    let changes: Vec<String> = st.map(|o| String::from_utf8_lossy(&o.stdout).lines().map(|x| x.to_string()).collect()).unwrap_or_default();
    let lanes = commits.iter().filter_map(|c| c.get("lane").and_then(|v| v.as_u64())).max().map(|m| m + 1).unwrap_or(1);
    Ok(serde_json::json!({ "ok": true, "branch": branch, "commits": commits, "edges": edges, "changes": changes, "lanes": lanes }))
}

#[tauri::command]
fn git_show(repo: String, rev: String) -> Result<serde_json::Value, String> {
    let safe: String = rev.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '~' || *c == '^').collect();
    if safe.is_empty() { return Err("版本号为空".into()); }
    let out = git_out(&repo, &["show", "--stat", "--patch", "--no-color", &safe])?;
    let mut s = String::from_utf8_lossy(&out.stdout).to_string();
    if s.chars().count() > 16000 { s = s.chars().take(16000).collect::<String>() + "\n…（已截断）"; }
    Ok(serde_json::json!({ "ok": out.status.success(), "text": s, "error": String::from_utf8_lossy(&out.stderr) }))
}

#[tauri::command]
fn git_action(repo: String, action: String, rev: String) -> Result<serde_json::Value, String> {
    let safe: String = rev.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '~' || *c == '^').collect();
    if safe.is_empty() { return Err("版本号为空".into()); }
    let out = match action.as_str() {
        "checkout" => git_out(&repo, &["checkout", &safe])?,
        "cherry-pick" => git_out(&repo, &["cherry-pick", &safe])?,
        "revert" => git_out(&repo, &["revert", "--no-edit", &safe])?,
        "reset-hard" => git_out(&repo, &["reset", "--hard", &safe])?,
        "reset-soft" => git_out(&repo, &["reset", "--soft", &safe])?,
        _ => return Err(format!("不支持的 Git 操作：{}", action)),
    };
    Ok(serde_json::json!({
        "ok": out.status.success(),
        "stdout": String::from_utf8_lossy(&out.stdout).to_string(),
        "stderr": String::from_utf8_lossy(&out.stderr).to_string(),
    }))
}

// ---------- MCP stdio 客户端（探测工具 / 调用工具） ----------
fn mcp_spawn_io(cmdline: &str, env: &[String], stdin_data: String, timeout_sec: u64) -> Result<(String, String), String> {
    let mut command;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command = std::process::Command::new("cmd");
        command.args(["/C", cmdline]);
        command.creation_flags(0x08000000);
    }
    #[cfg(not(target_os = "windows"))]
    { command = std::process::Command::new("sh"); command.args(["-c", cmdline]); }
    for kv in env {
        if let Some((k, v)) = kv.split_once('=') { command.env(k.trim(), v.trim()); }
    }
    command.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut child = command.spawn().map_err(|e| format!("启动 MCP 服务失败：{e}"))?;
    if let Some(mut sin) = child.stdin.take() {
        use std::io::Write;
        let _ = sin.write_all(stdin_data.as_bytes());
        let _ = sin.flush();
    }
    let mut so = child.stdout.take().ok_or("无法读取 stdout")?;
    let mut se = child.stderr.take().ok_or("无法读取 stderr")?;
    let t1 = std::thread::spawn(move || { let mut s = String::new(); use std::io::Read; let _ = so.read_to_string(&mut s); s });
    let t2 = std::thread::spawn(move || { let mut s = String::new(); use std::io::Read; let _ = se.read_to_string(&mut s); s });
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed().as_secs() >= timeout_sec {
                    let _ = child.kill(); let _ = child.wait(); break;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    let o = t1.join().unwrap_or_default();
    let e = t2.join().unwrap_or_default();
    Ok((o, e))
}

fn mcp_handshake(name: &str, args: &[String], env: &[String]) -> String {
    let cmdline = [name.to_string(), args.join(" ")].join(" ").trim().to_string();
    let mut payload = String::new();
    payload.push_str("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2024-11-05\",\"capabilities\":{},\"clientInfo\":{\"name\":\"FangCode\",\"version\":\"1.0\"}}}\n");
    payload.push_str("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n");
    payload
}

#[tauri::command]
fn mcp_probe(command: String, args: Vec<String>, env: Vec<String>, timeout_sec: Option<u64>) -> Result<serde_json::Value, String> {
    let mut input = mcp_handshake(&command, &args, &env);
    input.push_str("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\",\"params\":{}}\n");
    let cmdline = [command.clone(), args.join(" ")].join(" ").trim().to_string();
    let (stdout, stderr) = mcp_spawn_io(&cmdline, &env, input, timeout_sec.unwrap_or(12))?;
    let mut tools: Vec<serde_json::Value> = Vec::new();
    let mut server_info = serde_json::Value::Null;
    for line in stdout.lines() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) {
            if v.get("id") == Some(&serde_json::json!(2)) {
                if let Some(arr) = v.pointer("/result/tools").and_then(|x| x.as_array()) { tools.extend(arr.clone()); }
            }
            if v.get("id") == Some(&serde_json::json!(1)) {
                server_info = v.pointer("/result/serverInfo").cloned().unwrap_or(serde_json::Value::Null);
            }
        }
    }
    Ok(serde_json::json!({ "ok": !tools.is_empty(), "tools": tools, "serverInfo": server_info, "stdout": stdout.chars().take(4000).collect::<String>(), "stderr": stderr.chars().take(2000).collect::<String>() }))
}

#[tauri::command]
fn mcp_call(command: String, args: Vec<String>, env: Vec<String>, tool: String, arguments: serde_json::Value, timeout_sec: Option<u64>) -> Result<serde_json::Value, String> {
    let mut input = mcp_handshake(&command, &args, &env);
    input.push_str(&serde_json::json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":tool,"arguments":arguments}}).to_string());
    input.push('\n');
    let cmdline = [command.clone(), args.join(" ")].join(" ").trim().to_string();
    let (stdout, stderr) = mcp_spawn_io(&cmdline, &env, input, timeout_sec.unwrap_or(40))?;
    let mut result = serde_json::Value::Null;
    for line in stdout.lines() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) {
            if v.get("id") == Some(&serde_json::json!(3)) { result = v; }
        }
    }
    Ok(serde_json::json!({ "ok": result.get("error").is_none() && !result.is_null(), "result": result, "stderr": stderr.chars().take(2000).collect::<String>() }))
}

// ---------- 语音识别（Windows 本机 System.Speech，离线可用） ----------
fn kill_voice_child(g: &mut VoiceState) {
    if let Some(mut c) = g.child.take() {
        let _ = c.kill();
        let _ = c.wait();
    }
    if let Some(p) = g.stop_file.take() {
        let _ = fs::remove_file(p);
    }
    g.active = false;
}

#[tauri::command]
fn voice_start(app: tauri::AppHandle, st: tauri::State<'_, AppState>, lang: Option<String>) -> Result<bool, String> {
    #[cfg(not(windows))]
    {
        let _ = (app, st, lang);
        return Err("当前系统暂不支持本机语音识别".into());
    }
    #[cfg(windows)]
    {
        let mut g = st.voice.lock().map_err(|e| e.to_string())?;
        kill_voice_child(&mut g);
        g.lines.clear();
        g.gen = g.gen.wrapping_add(1);
        let my_gen = g.gen;
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let script_path = dir.join("voice_listen.ps1");
        fs::write(&script_path, include_str!("voice_listen.ps1")).map_err(|e| e.to_string())?;
        let stop_file = dir.join("voice_stop.flag");
        let _ = fs::remove_file(&stop_file);
        let lang = lang.filter(|x| !x.trim().is_empty()).unwrap_or_else(|| "zh-CN".to_string());
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script_path)
            .arg("-Lang")
            .arg(&lang)
            .arg("-StopFile")
            .arg(&stop_file)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        cmd.creation_flags(0x08000000);
        let mut child = cmd.spawn().map_err(|e| format!("无法启动语音识别：{e}"))?;
        let stdout = child.stdout.take();
        let lines_arc = st.voice.clone();
        thread::spawn(move || {
            if let Some(out) = stdout {
                let reader = BufReader::new(out);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(mut v) = lines_arc.lock() {
                        if v.gen != my_gen { break; }
                        if v.lines.len() > 240 { v.lines.drain(0..60); }
                        v.lines.push(line);
                    }
                }
            }
            if let Ok(mut v) = lines_arc.lock() {
                if v.gen == my_gen {
                    v.active = false;
                    v.lines.push("END\t".to_string());
                }
            }
        });
        g.child = Some(child);
        g.stop_file = Some(stop_file);
        g.active = true;
        Ok(true)
    }
}

#[tauri::command]
fn voice_poll(st: tauri::State<'_, AppState>) -> Result<Vec<String>, String> {
    let mut g = st.voice.lock().map_err(|e| e.to_string())?;
    Ok(std::mem::take(&mut g.lines))
}

/// 软停：只通知脚本结束采集，让引擎把最后一句识别完，不杀进程
#[tauri::command]
fn voice_finish(st: tauri::State<'_, AppState>) -> Result<bool, String> {
    let g = st.voice.lock().map_err(|e| e.to_string())?;
    if let Some(p) = g.stop_file.as_ref() {
        let _ = fs::write(p, b"stop");
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
fn voice_stop(st: tauri::State<'_, AppState>) -> Result<bool, String> {
    let mut g = st.voice.lock().map_err(|e| e.to_string())?;
    kill_voice_child(&mut g);
    Ok(true)
}

// ---------- 真实内存统计：主进程 + 全部子进程（含 WebView2）实际工作集 ----------
#[cfg(windows)]
fn memory_snapshot() -> serde_json::Value {
    use std::collections::{HashMap, HashSet};
    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }
    #[repr(C)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }
    #[repr(C)]
    struct MemoryStatusEx {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> isize;
        fn Process32FirstW(h_snapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
        fn CloseHandle(h_object: isize) -> i32;
        fn K32GetProcessMemoryInfo(process: isize, counters: *mut ProcessMemoryCounters, cb: u32) -> i32;
        fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
        fn GetLastError() -> u32;
    }
    #[link(name = "psapi")]
    extern "system" {
        fn QueryWorkingSet(h_process: isize, pv: *mut std::ffi::c_void, cb: u32) -> i32;
        fn QueryWorkingSetEx(h_process: isize, pv: *mut std::ffi::c_void, cb: u32) -> i32;
    }
    let raw_working_set = |handle: isize| -> usize {
        let mut pmc = ProcessMemoryCounters {
            cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
            page_fault_count: 0, peak_working_set_size: 0, working_set_size: 0,
            quota_peak_paged_pool_usage: 0, quota_paged_pool_usage: 0,
            quota_peak_non_paged_pool_usage: 0, quota_non_paged_pool_usage: 0,
            pagefile_usage: 0, peak_pagefile_usage: 0,
        };
        let ok = unsafe { K32GetProcessMemoryInfo(handle, &mut pmc, pmc.cb) } != 0;
        if ok { pmc.working_set_size } else { 0 }
    };
    // 任务管理器口径的“真实内存”：专用工作集（排除多进程共享页，不再把同一份共享内存重复相加）
    let working_set = |pid: u32| -> usize {
        let handle = unsafe { OpenProcess(0x0400 | 0x0010 | 0x1000, 0, pid) };
        if handle == 0 || handle == -1 { return 0; }
        let ws_fallback = raw_working_set(handle);
        let mut private_ws: Option<usize> = None;
        let mut buf_size: usize = 64 * 1024;
        while buf_size <= 32 * 1024 * 1024 {
            let mut buf: Vec<u64> = vec![0; buf_size / 8];
            let ok = unsafe { QueryWorkingSet(handle, buf.as_mut_ptr() as *mut std::ffi::c_void, buf_size as u32) } != 0;
            if ok {
                let n = buf[0] as usize;
                if n == 0 { private_ws = Some(0); }
                else if n < 4_000_000 {
                    let mut ex: Vec<u64> = vec![0; n * 2];
                    for i in 0..n {
                        let block = buf[1 + i];
                        let page = (block >> 12) as u64;
                        ex[i * 2] = page << 12;
                        ex[i * 2 + 1] = 0;
                    }
                    let ex_bytes = (n * 16) as u32;
                    let ok2 = unsafe { QueryWorkingSetEx(handle, ex.as_mut_ptr() as *mut std::ffi::c_void, ex_bytes) } != 0;
                    if ok2 {
                        let mut private_pages: usize = 0;
                        for i in 0..n {
                            let attr = ex[i * 2 + 1];
                            let valid = attr & 1 != 0;
                            let shared = (attr >> 15) & 1 != 0;
                            if valid && !shared { private_pages += 1; }
                        }
                        private_ws = Some(private_pages * 4096);
                    }
                }
                break;
            }
            let err = unsafe { GetLastError() };
            if err != 24 { break; } // ERROR_BAD_LENGTH 之外直接回退
            buf_size *= 2;
        }
        unsafe { CloseHandle(handle); }
        private_ws.unwrap_or(ws_fallback)
    };

    let self_pid = std::process::id();
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut names: HashMap<u32, String> = HashMap::new();
    let snap = unsafe { CreateToolhelp32Snapshot(0x2, 0) };
    if snap != -1 && snap != 0 {
        let mut entry = ProcessEntry32W {
            dw_size: std::mem::size_of::<ProcessEntry32W>() as u32,
            cnt_usage: 0, th32_process_id: 0, th32_default_heap_id: 0, th32_module_id: 0, cnt_threads: 0,
            th32_parent_process_id: 0, pc_pri_class_base: 0, dw_flags: 0, sz_exe_file: [0; 260],
        };
        let mut ok = unsafe { Process32FirstW(snap, &mut entry) } != 0;
        while ok {
            let end = entry.sz_exe_file.iter().position(|&c| c == 0).unwrap_or(entry.sz_exe_file.len());
            let name = String::from_utf16_lossy(&entry.sz_exe_file[..end]).to_ascii_lowercase();
            let pid = entry.th32_process_id;
            names.insert(pid, name);
            if pid != entry.th32_parent_process_id { children.entry(entry.th32_parent_process_id).or_default().push(pid); }
            ok = unsafe { Process32NextW(snap, &mut entry) } != 0;
        }
        unsafe { CloseHandle(snap); }
    }
    let mut seen: HashSet<u32> = HashSet::new();
    let mut stack: Vec<u32> = vec![self_pid];
    let mut total: usize = 0;
    let mut self_bytes: usize = 0;
    let mut webview_bytes: usize = 0;
    let mut process_count: usize = 0;
    while let Some(pid) = stack.pop() {
        if !seen.insert(pid) { continue; }
        let ws = working_set(pid);
        total += ws;
        process_count += 1;
        if pid == self_pid { self_bytes = ws; }
        if names.get(&pid).map(|n| n.contains("webview")).unwrap_or(false) { webview_bytes += ws; }
        if let Some(list) = children.get(&pid) {
            for cid in list { if !seen.contains(cid) { stack.push(*cid); } }
        }
    }
    let mut sys = MemoryStatusEx {
        dw_length: std::mem::size_of::<MemoryStatusEx>() as u32, dw_memory_load: 0,
        ull_total_phys: 0, ull_avail_phys: 0, ull_total_page_file: 0, ull_avail_page_file: 0,
        ull_total_virtual: 0, ull_avail_virtual: 0, ull_avail_extended_virtual: 0,
    };
    let sys_ok = unsafe { GlobalMemoryStatusEx(&mut sys) } != 0;
    serde_json::json!({
        "totalBytes": total as u64,
        "selfBytes": self_bytes as u64,
        "webviewBytes": webview_bytes as u64,
        "processCount": process_count,
        "systemTotalBytes": if sys_ok { sys.ull_total_phys } else { 0 },
        "systemAvailableBytes": if sys_ok { sys.ull_avail_phys } else { 0 },
    })
}

#[cfg(not(windows))]
fn memory_snapshot() -> serde_json::Value {
    serde_json::json!({ "totalBytes": 0, "selfBytes": 0, "webviewBytes": 0, "processCount": 0, "systemTotalBytes": 0, "systemAvailableBytes": 0 })
}

#[tauri::command]
async fn app_memory() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(memory_snapshot).await.map_err(|e| e.to_string())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = fangcode_core::cli_set_key(&args) {
        std::process::exit(code);
    }
    tauri::Builder::default()
        .manage(AppState { core: Mutex::new(None), voice: Arc::new(Mutex::new(VoiceState::default())) })
        .invoke_handler(tauri::generate_handler![
            app_info, app_memory, store_read, store_write, save_app_file,
            list_plugin_files, save_plugin_file, delete_plugin_file,
            kv_get, kv_set,
            key_store, key_get, key_delete, key_list,
            session_upsert, session_list, session_read, session_delete,
            audit_append, audit_list, usage_record, heatmap_query,
            snapshot_upsert, snapshot_list, snapshot_read, snapshot_delete,
            state_sync, db_stats, list_provider_keys,
            read_text_file, read_image_file, stat_path, open_external, reveal_path, pick_file, save_export_file,
            save_engine_file, list_engine_files, delete_engine_file,
            pick_folder, scan_workspace, write_workspace_file, write_workspace_binary, run_shell,
            terminal_exec, terminal_cd,
            extract_builtin_skill,
            set_fullscreen, is_fullscreen, quit_app,
            git_graph, git_show, git_action, mcp_probe, mcp_call,
            voice_start, voice_poll, voice_finish, voice_stop
        ])
        .on_permission_request(|_, kind| match kind {
            tauri::webview::PermissionKind::Microphone => tauri::webview::PermissionResponse::Allow,
            _ => tauri::webview::PermissionResponse::Default,
        })
        .run(tauri::generate_context!())
        .expect("error while running FangCode");
}