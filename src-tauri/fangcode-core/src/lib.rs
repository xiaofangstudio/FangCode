//! FangCode 桌面核心
//! - SQLite：会话 / 审计 / 用量 / 快照 / 键值
//! - DPAPI（Windows CryptProtectData）：供应商 API Key 加密落盘，绑定当前 Windows 用户
use rusqlite::{params, Connection};
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;

pub struct Core {
    db: Mutex<Connection>,
}

// ---------------- base64（自实现，免额外依赖） ----------------
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn b64_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

pub fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    let mut acc: u32 = 0;
    let mut bits = 0;
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    for c in s.bytes() {
        if c == b'=' || c == b'\n' || c == b'\r' {
            continue;
        }
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("base64 非法字符".into()),
        } as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Ok(out)
}

// ---------------- DPAPI ----------------
#[cfg(windows)]
mod dpapi {
    use super::*;
    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_in: *const DataBlob,
            sz_desc: *const u16,
            p_entropy: *const DataBlob,
            pv_reserved: *mut core::ffi::c_void,
            p_prompt: *const core::ffi::c_void,
            flags: u32,
            p_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            p_in: *const DataBlob,
            ppsz_desc: *mut *mut u16,
            p_entropy: *const DataBlob,
            pv_reserved: *mut core::ffi::c_void,
            p_prompt: *const core::ffi::c_void,
            flags: u32,
            p_out: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(hmem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }
    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        unsafe {
            let mut input = DataBlob { cb_data: plain.len() as u32, pb_data: plain.as_ptr() as *mut u8 };
            let mut output = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
            let ok = CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output);
            if ok == 0 {
                return Err("DPAPI 加密失败".into());
            }
            let out = std::slice::from_raw_parts(output.pb_data, output.cb_data as usize).to_vec();
            LocalFree(output.pb_data as *mut core::ffi::c_void);
            Ok(out)
        }
    }

    pub fn unprotect(sealed: &[u8]) -> Result<Vec<u8>, String> {
        unsafe {
            let mut input = DataBlob { cb_data: sealed.len() as u32, pb_data: sealed.as_ptr() as *mut u8 };
            let mut output = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
            let ok = CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output);
            if ok == 0 {
                return Err("DPAPI 解密失败（密钥不属于当前 Windows 用户或数据已损坏）".into());
            }
            let out = std::slice::from_raw_parts(output.pb_data, output.cb_data as usize).to_vec();
            LocalFree(output.pb_data as *mut core::ffi::c_void);
            Ok(out)
        }
    }
}

#[cfg(not(windows))]
mod dpapi {
    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> { Ok(plain.to_vec()) }
    pub fn unprotect(sealed: &[u8]) -> Result<Vec<u8>, String> { Ok(sealed.to_vec()) }
}

impl Core {
    pub fn open(path: &Path) -> Result<Core, String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS secrets (provider TEXT PRIMARY KEY, blob TEXT NOT NULL, updated_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, project TEXT, updated_at INTEGER NOT NULL, data TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT, actor TEXT, summary TEXT, detail TEXT, model TEXT, tokens_in INTEGER DEFAULT 0, tokens_out INTEGER DEFAULT 0, cost REAL DEFAULT 0);
             CREATE TABLE IF NOT EXISTS usage (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, session_id TEXT, model TEXT, provider TEXT, kind TEXT, tokens_in INTEGER DEFAULT 0, tokens_out INTEGER DEFAULT 0, cost REAL DEFAULT 0);
             CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, title TEXT, data TEXT NOT NULL);
             CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage(ts);
             CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(ts);",
        )
        .map_err(|e| e.to_string())?;
        Ok(Core { db: Mutex::new(conn) })
    }

    // ---------- kv ----------
    pub fn kv_set(&self, k: &str, v: &str) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute("INSERT INTO kv(k,v) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=excluded.v", params![k, v]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn kv_get(&self, k: &str) -> Result<Option<String>, String> {
        let c = self.db.lock().unwrap();
        let mut st = c.prepare("SELECT v FROM kv WHERE k=?1").map_err(|e| e.to_string())?;
        let mut rows = st.query(params![k]).map_err(|e| e.to_string())?;
        if let Some(r) = rows.next().map_err(|e| e.to_string())? {
            return Ok(Some(r.get::<_, String>(0).map_err(|e| e.to_string())?));
        }
        Ok(None)
    }

    // ---------- secrets（DPAPI） ----------
    pub fn key_store(&self, provider: &str, key: &str) -> Result<(), String> {
        let sealed = dpapi::protect(key.as_bytes())?;
        let c = self.db.lock().unwrap();
        c.execute(
            "INSERT INTO secrets(provider,blob,updated_at) VALUES(?1,?2,?3) ON CONFLICT(provider) DO UPDATE SET blob=excluded.blob, updated_at=excluded.updated_at",
            params![provider, b64_encode(&sealed), now_ms()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn key_get(&self, provider: &str) -> Result<Option<String>, String> {
        let blob: Option<String> = {
            let c = self.db.lock().unwrap();
            let mut st = c.prepare("SELECT blob FROM secrets WHERE provider=?1").map_err(|e| e.to_string())?;
            let mut rows = st.query(params![provider]).map_err(|e| e.to_string())?;
            match rows.next().map_err(|e| e.to_string())? {
                Some(r) => Some(r.get::<_, String>(0).map_err(|e| e.to_string())?),
                None => None,
            }
        };
        match blob {
            None => Ok(None),
            Some(b) => {
                let raw = b64_decode(&b)?;
                let plain = dpapi::unprotect(&raw)?;
                Ok(Some(String::from_utf8(plain).map_err(|e| e.to_string())?))
            }
        }
    }

    pub fn key_delete(&self, provider: &str) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute("DELETE FROM secrets WHERE provider=?1", params![provider]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn key_list(&self) -> Result<Vec<String>, String> {
        let c = self.db.lock().unwrap();
        let mut st = c.prepare("SELECT provider FROM secrets ORDER BY provider").map_err(|e| e.to_string())?;
        let rows = st.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    // ---------- sessions ----------
    pub fn session_upsert(&self, id: &str, title: &str, project: &str, updated_at: i64, data: &str) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute(
            "INSERT INTO sessions(id,title,project,updated_at,data) VALUES(?1,?2,?3,?4,?5)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, project=excluded.project, updated_at=excluded.updated_at, data=excluded.data",
            params![id, title, project, updated_at, data],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn session_list(&self) -> Result<Vec<Value>, String> {
        let c = self.db.lock().unwrap();
        let mut st = c.prepare("SELECT id,title,project,updated_at FROM sessions ORDER BY updated_at DESC").map_err(|e| e.to_string())?;
        let rows = st
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?,
                    "project": r.get::<_, Option<String>>(2)?, "updatedAt": r.get::<_, i64>(3)?
                }))
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    pub fn session_read(&self, id: &str) -> Result<Option<String>, String> {
        let c = self.db.lock().unwrap();
        let mut st = c.prepare("SELECT data FROM sessions WHERE id=?1").map_err(|e| e.to_string())?;
        let mut rows = st.query(params![id]).map_err(|e| e.to_string())?;
        if let Some(r) = rows.next().map_err(|e| e.to_string())? {
            return Ok(Some(r.get::<_, String>(0).map_err(|e| e.to_string())?));
        }
        Ok(None)
    }

    pub fn session_delete(&self, id: &str) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute("DELETE FROM sessions WHERE id=?1", params![id]).map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---------- audit / usage ----------
    pub fn audit_append(&self, ts: i64, kind: &str, actor: &str, summary: &str, detail: &str, model: &str, tin: i64, tout: i64, cost: f64) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute(
            "INSERT INTO audit(ts,kind,actor,summary,detail,model,tokens_in,tokens_out,cost) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![ts, kind, actor, summary, detail, model, tin, tout, cost],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn audit_list(&self, limit: i64) -> Result<Vec<Value>, String> {
        let c = self.db.lock().unwrap();
        let mut st = c.prepare("SELECT ts,kind,actor,summary,detail,model,tokens_in,tokens_out,cost FROM audit ORDER BY ts DESC, id DESC LIMIT ?1").map_err(|e| e.to_string())?;
        let rows = st
            .query_map(params![limit], |r| {
                Ok(serde_json::json!({
                    "ts": r.get::<_, i64>(0)?, "kind": r.get::<_, Option<String>>(1)?, "actor": r.get::<_, Option<String>>(2)?,
                    "summary": r.get::<_, Option<String>>(3)?, "detail": r.get::<_, Option<String>>(4)?, "model": r.get::<_, Option<String>>(5)?,
                    "tokensIn": r.get::<_, i64>(6)?, "tokensOut": r.get::<_, i64>(7)?, "cost": r.get::<_, f64>(8)?
                }))
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    pub fn usage_record(&self, ts: i64, session_id: &str, model: &str, provider: &str, kind: &str, tin: i64, tout: i64, cost: f64) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute(
            "INSERT INTO usage(ts,session_id,model,provider,kind,tokens_in,tokens_out,cost) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![ts, session_id, model, provider, kind, tin, tout, cost],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// 用量热力：按 日期 × 模型 聚合；改动热力：审计里的改动条目按摘要计数
    pub fn heatmap_query(&self) -> Result<Value, String> {
        let c = self.db.lock().unwrap();
        let mut usage_rows = Vec::new();
        {
            let mut st = c
                .prepare("SELECT strftime('%Y-%m-%d', ts/1000, 'unixepoch', 'localtime') d, COALESCE(model,'未知'), SUM(tokens_in+tokens_out), SUM(cost), COUNT(*) FROM usage GROUP BY d, model ORDER BY d DESC LIMIT 400")
                .map_err(|e| e.to_string())?;
            let rows = st
                .query_map([], |r| {
                    Ok(serde_json::json!({
                        "date": r.get::<_, Option<String>>(0)?.unwrap_or_default(), "model": r.get::<_, String>(1)?,
                        "tokens": r.get::<_, i64>(2)?, "cost": r.get::<_, f64>(3)?, "calls": r.get::<_, i64>(4)?
                    }))
                })
                .map_err(|e| e.to_string())?;
            for r in rows { if let Ok(v) = r { usage_rows.push(v); } }
        }
        let mut edit_rows = Vec::new();
        {
            let mut st = c
                .prepare("SELECT summary, COUNT(*) c, MAX(ts) FROM audit WHERE kind IN ('edit','diff','selfmod','apply') GROUP BY summary HAVING c > 0 ORDER BY c DESC LIMIT 120")
                .map_err(|e| e.to_string())?;
            let rows = st
                .query_map([], |r| {
                    Ok(serde_json::json!({
                        "summary": r.get::<_, Option<String>>(0)?.unwrap_or_default(), "count": r.get::<_, i64>(1)?, "lastTs": r.get::<_, i64>(2)?
                    }))
                })
                .map_err(|e| e.to_string())?;
            for r in rows { if let Ok(v) = r { edit_rows.push(v); } }
        }
        Ok(serde_json::json!({ "usage": usage_rows, "edits": edit_rows }))
    }

    // ---------- snapshots ----------
    pub fn snapshot_upsert(&self, id: &str, ts: i64, title: &str, data: &str) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute(
            "INSERT INTO snapshots(id,ts,title,data) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET ts=excluded.ts, title=excluded.title, data=excluded.data",
            params![id, ts, title, data],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn snapshot_list(&self) -> Result<Vec<Value>, String> {
        let c = self.db.lock().unwrap();
        let mut st = c.prepare("SELECT id,ts,title FROM snapshots ORDER BY ts DESC").map_err(|e| e.to_string())?;
        let rows = st
            .query_map([], |r| Ok(serde_json::json!({ "id": r.get::<_, String>(0)?, "ts": r.get::<_, i64>(1)?, "title": r.get::<_, Option<String>>(2)? })))
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    pub fn snapshot_read(&self, id: &str) -> Result<Option<String>, String> {
        let c = self.db.lock().unwrap();
        let mut st = c.prepare("SELECT data FROM snapshots WHERE id=?1").map_err(|e| e.to_string())?;
        let mut rows = st.query(params![id]).map_err(|e| e.to_string())?;
        if let Some(r) = rows.next().map_err(|e| e.to_string())? {
            return Ok(Some(r.get::<_, String>(0).map_err(|e| e.to_string())?));
        }
        Ok(None)
    }

    pub fn snapshot_delete(&self, id: &str) -> Result<(), String> {
        let c = self.db.lock().unwrap();
        c.execute("DELETE FROM snapshots WHERE id=?1", params![id]).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// 整包状态同步：把前端的存档 JSON 拆进 sessions / audit / usage / snapshots / kv
    pub fn state_sync(&self, json: &str) -> Result<Value, String> {
        let v: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let mut c = self.db.lock().unwrap();
        let tx = c.transaction().map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO kv(k,v) VALUES('app_state',?1) ON CONFLICT(k) DO UPDATE SET v=excluded.v", params![json]).map_err(|e| e.to_string())?;

        let mut session_ids: Vec<String> = Vec::new();
        if let Some(arr) = v.get("sessions").and_then(|x| x.as_array()) {
            for s in arr {
                let id = s.get("id").and_then(|x| x.as_str()).unwrap_or("");
                if id.is_empty() { continue; }
                let title = s.get("title").and_then(|x| x.as_str()).unwrap_or("会话");
                let project = s.get("project").and_then(|x| x.as_str()).unwrap_or("");
                let updated = s.get("updatedAt").and_then(|x| x.as_i64()).unwrap_or(0);
                tx.execute(
                    "INSERT INTO sessions(id,title,project,updated_at,data) VALUES(?1,?2,?3,?4,?5)
                     ON CONFLICT(id) DO UPDATE SET title=excluded.title, project=excluded.project, updated_at=excluded.updated_at, data=excluded.data",
                    params![id, title, project, updated, s.to_string()],
                )
                .map_err(|e| e.to_string())?;
                session_ids.push(id.to_string());
            }
        }
        // 删除已不存在的会话
        {
            let mut st = tx.prepare("SELECT id FROM sessions").map_err(|e| e.to_string())?;
            let existing: Vec<String> = st.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?.filter_map(|r| r.ok()).collect();
            drop(st);
            for id in existing { if !session_ids.contains(&id) { tx.execute("DELETE FROM sessions WHERE id=?1", params![id]).map_err(|e| e.to_string())?; } }
        }

        // 审计与用量：按当前存档重建
        tx.execute("DELETE FROM audit", []).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM usage", []).map_err(|e| e.to_string())?;
        if let Some(arr) = v.get("audit").and_then(|x| x.as_array()) {
            for a in arr {
                let ts = a.get("ts").and_then(|x| x.as_i64()).unwrap_or(0);
                let kind = a.get("kind").and_then(|x| x.as_str()).unwrap_or("");
                let actor = a.get("actor").and_then(|x| x.as_str()).unwrap_or("");
                let summary = a.get("summary").and_then(|x| x.as_str()).unwrap_or("");
                let detail = a.get("detail").and_then(|x| x.as_str()).unwrap_or("");
                let model = a.get("model").and_then(|x| x.as_str()).unwrap_or("");
                let tin = a.get("tokensIn").and_then(|x| x.as_i64()).unwrap_or(0);
                let tout = a.get("tokensOut").and_then(|x| x.as_i64()).unwrap_or(0);
                let cost = a.get("cost").and_then(|x| x.as_f64()).unwrap_or(0.0);
                tx.execute(
                    "INSERT INTO audit(ts,kind,actor,summary,detail,model,tokens_in,tokens_out,cost) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                    params![ts, kind, actor, summary, detail, model, tin, tout, cost],
                )
                .map_err(|e| e.to_string())?;
                if !model.is_empty() && (tin > 0 || tout > 0) {
                    tx.execute(
                        "INSERT INTO usage(ts,session_id,model,provider,kind,tokens_in,tokens_out,cost) VALUES(?1,'',?2,'',?3,?4,?5,?6)",
                        params![ts, model, kind, tin, tout, cost],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }

        // 快照
        if let Some(arr) = v.get("snapshots").and_then(|x| x.as_array()) {
            for s in arr {
                let id = s.get("id").and_then(|x| x.as_str()).unwrap_or("");
                if id.is_empty() { continue; }
                let ts = s.get("ts").and_then(|x| x.as_i64()).unwrap_or(0);
                let title = s.get("title").and_then(|x| x.as_str()).unwrap_or("");
                tx.execute(
                    "INSERT INTO snapshots(id,ts,title,data) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET ts=excluded.ts, title=excluded.title, data=excluded.data",
                    params![id, ts, title, s.to_string()],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(serde_json::json!({ "sessions": session_ids.len(), "ok": true }))
    }

    pub fn stats(&self) -> Result<Value, String> {
        let c = self.db.lock().unwrap();
        let count = |t: &str| -> i64 {
            c.query_row(&format!("SELECT COUNT(*) FROM {}", t), [], |r| r.get(0)).unwrap_or(0)
        };
        Ok(serde_json::json!({
            "sessions": count("sessions"), "audit": count("audit"), "usage": count("usage"),
            "snapshots": count("snapshots"), "secrets": count("secrets")
        }))
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// CLI：--set-key <provider> <key> / --has-key <provider> / --list-keys，操作本机密钥库后退出
pub fn cli_set_key(args: &[String]) -> Option<i32> {
    if args.is_empty() { return None; }
    let db = default_db_path();
    let mut log = |msg: String| {
        println!("{}", msg);
        let _ = std::fs::create_dir_all(db.parent().unwrap_or(std::path::Path::new(".")));
        let _ = std::fs::write(db.with_file_name("cli-out.txt"), &msg);
    };
    match args[0].as_str() {
        "--set-key" if args.len() >= 3 => match Core::open(&db).and_then(|c| c.key_store(&args[1], &args[2])) {
            Ok(()) => { log(format!("已保存 {} 的密钥（DPAPI）→ {}", args[1], db.display())); Some(0) }
            Err(e) => { log(format!("保存失败：{}", e)); Some(1) }
        },
        "--has-key" if args.len() >= 2 => match Core::open(&db).and_then(|c| c.key_get(&args[1])) {
            Ok(Some(k)) => { log(format!("OK len={} tail={}", k.len(), k.chars().rev().take(4).collect::<String>().chars().rev().collect::<String>())); Some(0) }
            Ok(None) => { log("MISSING".into()); Some(2) }
            Err(e) => { log(format!("读取失败：{}", e)); Some(1) }
        },
        "--list-keys" => match Core::open(&db).and_then(|c| c.key_list()) {
            Ok(list) => { log(list.join(", ")); Some(0) }
            Err(e) => { log(format!("读取失败：{}", e)); Some(1) }
        },
        _ => None,
    }
}

pub fn default_db_path() -> std::path::PathBuf {
    let base = std::env::var("APPDATA").map(std::path::PathBuf::from).unwrap_or_else(|_| std::path::PathBuf::from("."));
    base.join("com.xiaofang.fangcode").join("fangcode.db")
}