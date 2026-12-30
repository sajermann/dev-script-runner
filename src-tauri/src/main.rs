#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod job;
mod log;
mod procs;
mod tree;

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use tauri::{Manager, RunEvent};
use tauri_plugin_window_state::StateFlags;

/// Where the app keeps its data (config, logs, window state).
static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

fn data_dir() -> &'static Path {
    DATA_DIR.get().expect("data dir is set in main")
}

/// The old place, in the user's AppData (also the fallback when the app's folder is read-only).
fn appdata_dir() -> PathBuf {
    PathBuf::from(std::env::var("APPDATA").unwrap_or_default()).join("com.devscriptrunner.desktop")
}

fn writable(dir: &Path) -> bool {
    let probe = dir.join(".write-test");
    let ok = std::fs::create_dir_all(dir).is_ok() && std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(probe);
    ok
}

/// A `data` folder next to the app: beside the .exe, or at the project root in development.
/// If that folder cannot be written (the app sits in Program Files, say), AppData is used.
fn pick_data_dir() -> PathBuf {
    let here = if cfg!(debug_assertions) {
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().map(|p| p.join("data"))
    } else {
        std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("data")))
    };
    match here {
        Some(dir) if writable(&dir) => dir,
        _ => appdata_dir(),
    }
}

/// First start in the new place: the config from AppData comes along, so nothing is lost.
fn bring_old_config(dir: &Path) {
    let old = appdata_dir().join("config.json");
    let new = dir.join("config.json");
    if dir != appdata_dir() && !new.exists() && old.exists() {
        let _ = std::fs::copy(old, new);
    }
}

fn config_path() -> Result<PathBuf, String> {
    let dir = data_dir();
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

#[tauri::command]
fn load_config() -> Result<Value, String> {
    let path = config_path()?;
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("config.json inválido: {e}")),
        Err(_) => Ok(Value::Object(Default::default())),
    }
}

#[tauri::command]
fn save_config(config: Value) -> Result<(), String> {
    let path = config_path()?;
    let text = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    // Write then rename, so a crash mid-write never leaves a half file.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// Copy of config.json kept aside (`config.<tag>.bak.json`): before an old version is converted
/// (tag `v0`, `v1`...: only the first copy is kept, the one closest to what the user had) and
/// before an import (tag `before-import`, replaced each time).
#[tauri::command]
fn backup_config(tag: String, overwrite: bool) -> Result<(), String> {
    if tag.is_empty() || !tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("invalid backup tag: {tag}"));
    }
    let path = config_path()?;
    let backup = path.with_file_name(format!("config.{tag}.bak.json"));
    if path.exists() && (overwrite || !backup.exists()) {
        std::fs::copy(&path, &backup).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Backup of the config to a file the user picked.
#[tauri::command]
fn export_config(path: String, config: Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

/// Reads a config backup the user picked; the front checks its shape and version.
#[tauri::command]
fn read_config_file(path: String) -> Result<Value, String> {
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())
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
fn default_log_dir() -> String {
    data_dir().join("logs").to_string_lossy().into_owned()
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
    let dir = pick_data_dir();
    bring_old_config(&dir);
    // An absolute name: the plugin joins it to its own folder, and joining an absolute
    // path gives that path, so the window state lives with the rest of the data.
    let window_state = dir.join("window-state.json").to_string_lossy().into_owned();
    DATA_DIR.set(dir).expect("data dir set once");

    let procs = Arc::new(procs::Procs::default());
    let app = tauri::Builder::default()
        // First plugin: a second launch only brings this window forward and exits, before
        // anything below runs (so it never stops this instance's processes as leftovers).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Size, position (which monitor) and maximized state come back as they were.
        // Visibility is left out: the window is created hidden and `setup` always shows it.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filename(window_state)
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .setup(|app| {
            // Created hidden (tauri.conf.json) and shown only here, after the plugin put it back
            // in place; otherwise it flashes at the default position first.
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
            }
            // Whatever a previous run could not stop (the app was killed or crashed) is stopped now.
            procs::cleanup_leftovers();
            Ok(())
        })
        .manage(procs.clone())
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_config,
            backup_config,
            export_config,
            read_config_file,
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
