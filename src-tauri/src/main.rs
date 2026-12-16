#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod job;
mod log;
mod procs;
mod tree;

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager, RunEvent};

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

#[tauri::command]
fn load_config(app: AppHandle) -> Result<Value, String> {
    let path = config_path(&app)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("config.json inválido: {e}")),
        Err(_) => Ok(Value::Object(Default::default())),
    }
}

#[tauri::command]
fn save_config(app: AppHandle, config: Value) -> Result<(), String> {
    let path = config_path(&app)?;
    let text = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    // Write then rename, so a crash mid-write never leaves a half file.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct Script {
    name: String,
    command: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PackageInfo {
    name: String,
    dir: String,
    manager: String,
    scripts: Vec<Script>,
    /// The file exactly as read, so the window can show what was loaded.
    raw: String,
}

/// Picks the package manager from the lockfile next to package.json.
fn detect_manager(dir: &Path) -> &'static str {
    if dir.join("pnpm-lock.yaml").exists() {
        "pnpm"
    } else if dir.join("yarn.lock").exists() {
        "yarn"
    } else if dir.join("bun.lockb").exists() || dir.join("bun.lock").exists() {
        "bun"
    } else {
        "npm"
    }
}

#[tauri::command]
fn read_package(path: String) -> Result<PackageInfo, String> {
    let path = PathBuf::from(path);
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Não consegui ler {}: {e}", path.display()))?;
    let json: Value = serde_json::from_str(&text).map_err(|e| format!("package.json inválido: {e}"))?;
    let dir = path.parent().ok_or("Caminho sem pasta")?;
    let name = json
        .get("name")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let scripts = json
        .get("scripts")
        .and_then(Value::as_object)
        .map(|m| {
            m.iter()
                .map(|(k, v)| Script {
                    name: k.clone(),
                    command: v.as_str().unwrap_or_default().to_string(),
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(PackageInfo {
        name,
        dir: dir.to_string_lossy().into_owned(),
        manager: detect_manager(dir).into(),
        scripts,
        raw: text,
    })
}

/// Where logs go unless the user picks another folder in the settings.
#[tauri::command]
fn default_log_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("logs").to_string_lossy().into_owned())
}

/// Opens a log file in the default editor, or a folder in Explorer (created if missing).
/// Explorer starts it, so nothing opened here joins a command's process tree.
#[tauri::command]
fn open_path(path: String, dir: bool) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if dir {
        std::fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    } else if !p.is_file() || p.extension().and_then(|e| e.to_str()) != Some("log") {
        return Err(format!("Arquivo não encontrado: {path}"));
    }
    std::process::Command::new("explorer.exe")
        .arg(&p)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn main() {
    // Whatever a previous run could not stop (the app was killed or crashed) is stopped now.
    procs::cleanup_leftovers();
    let procs = Arc::new(procs::Procs::default());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(procs.clone())
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_config,
            read_package,
            procs::start_process,
            procs::stop_process,
            procs::resize_all,
            procs::list_running,
            default_log_dir,
            open_path,
            log::cleanup_logs,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Dev Script Runner");

    app.run(move |_, event| {
        if let RunEvent::Exit = event {
            procs::kill_all(&procs);
        }
    });
}
