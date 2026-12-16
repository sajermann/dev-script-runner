//! Runs commands inside a pseudo-terminal (so colors and progress output look like a
//! real terminal), streams their output to the window and reports when they end,
//! whoever ended them: the user, a crash, or another program killing them.

use crate::job::Job;
use crate::log::{LogSpec, LogWriter};
use crate::tree::{self, Tracked};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

struct Proc {
    run_id: u64,
    master: Option<Box<dyn MasterPty + Send>>,
    job: Arc<Job>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    stopping: Arc<AtomicBool>,
    log_path: Option<String>,
    log: Arc<Mutex<Option<LogWriter>>>,
}

#[derive(Default)]
pub struct Procs {
    map: Mutex<HashMap<String, Proc>>,
    next_run: AtomicU64,
    /// Every process each command started, by PID: the net for those that leave the job.
    tracked: Mutex<HashMap<String, Tracked>>,
}

impl Procs {
    /// Writes every tracked process to disk, so the next start can stop what a crash left.
    fn save_registry(&self) {
        let all: Vec<[u64; 2]> = self
            .tracked
            .lock()
            .unwrap()
            .values()
            .flat_map(|t| t.iter().map(|(p, c)| [*p as u64, *c]))
            .collect();
        let path = registry_path();
        if all.is_empty() {
            let _ = std::fs::remove_file(path);
        } else if let Ok(text) = serde_json::to_string(&all) {
            let _ = std::fs::create_dir_all(script_dir());
            let _ = std::fs::write(path, text);
        }
    }

    /// Kills every process the command started, including those outside the job.
    fn kill_tracked(&self, id: &str) {
        let tracked = self.tracked.lock().unwrap().get(id).cloned();
        if let Some(t) = tracked {
            tree::kill_tree(&t);
        }
    }
}

fn registry_path() -> PathBuf {
    script_dir().join("running.json")
}

/// Stops the processes a previous run left behind (the app was killed or crashed).
pub fn cleanup_leftovers() {
    let path = registry_path();
    if let Ok(text) = std::fs::read_to_string(&path) {
        if let Ok(list) = serde_json::from_str::<Vec<[u64; 2]>>(&text) {
            let t: Tracked = list.into_iter().map(|[p, c]| (p as u32, c)).collect();
            tree::kill_tree(&t);
        }
    }
    let _ = std::fs::remove_file(path);
    // Script files of runs that never got to clean up after themselves.
    if let Ok(entries) = std::fs::read_dir(script_dir()) {
        for e in entries.flatten() {
            let p = e.path();
            if matches!(p.extension().and_then(|x| x.to_str()), Some("cmd" | "sh")) {
                let _ = std::fs::remove_file(p);
            }
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OutputEvent<'a> {
    id: &'a str,
    run_id: u64,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExitEvent {
    id: String,
    run_id: u64,
    code: Option<u32>,
    /// True when the user pressed stop; false when it ended on its own or was killed elsewhere.
    stopped: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInfo {
    id: String,
    run_id: u64,
    log_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartInfo {
    run_id: u64,
    /// Where this play's output is being saved, when saving is on.
    log_path: Option<String>,
    /// Saving was on but the file could not be made; the command runs anyway.
    log_error: Option<String>,
}

fn script_dir() -> PathBuf {
    std::env::temp_dir().join("dev-script-runner")
}

/// The command goes in a script file rather than on the command line: the pty library
/// quotes arguments the C way (\"), which cmd.exe does not understand.
fn write_script(id: &str, run_id: u64, cwd: &str, command: &str) -> Result<PathBuf, String> {
    let dir = script_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe: String = id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .take(60)
        .collect();
    #[cfg(windows)]
    {
        let path = dir.join(format!("{safe}-{run_id}.cmd"));
        // chcp first: the lines after it are read as UTF-8, so accented paths work.
        let body = format!(
            "@echo off\r\nchcp 65001 >nul\r\ncd /d \"{cwd}\"\r\n{command}\r\n"
        );
        std::fs::write(&path, body).map_err(|e| e.to_string())?;
        Ok(path)
    }
    #[cfg(not(windows))]
    {
        let path = dir.join(format!("{safe}-{run_id}.sh"));
        let body = format!("cd '{}'\n{command}\n", cwd.replace('\'', "'\\''"));
        std::fs::write(&path, body).map_err(|e| e.to_string())?;
        Ok(path)
    }
}

/// Decodes UTF-8 across read boundaries: a character split between two reads is kept
/// for the next one instead of turning into garbage.
fn decode(carry: &mut Vec<u8>, chunk: &[u8]) -> String {
    carry.extend_from_slice(chunk);
    let mut out = String::new();
    loop {
        match std::str::from_utf8(carry) {
            Ok(s) => {
                out.push_str(s);
                carry.clear();
                return out;
            }
            Err(e) => {
                let good = e.valid_up_to();
                out.push_str(std::str::from_utf8(&carry[..good]).unwrap());
                match e.error_len() {
                    // Incomplete sequence at the end: wait for more bytes.
                    None => {
                        carry.drain(..good);
                        return out;
                    }
                    Some(bad) => {
                        out.push('\u{FFFD}');
                        carry.drain(..good + bad);
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub fn start_process(
    app: AppHandle,
    state: State<'_, Arc<Procs>>,
    id: String,
    cwd: String,
    command: String,
    cols: u16,
    rows: u16,
    log: Option<LogSpec>,
) -> Result<StartInfo, String> {
    let procs = state.inner().clone();
    if procs.map.lock().unwrap().contains_key(&id) {
        return Err("Já está rodando".into());
    }
    if !std::path::Path::new(&cwd).is_dir() {
        return Err(format!("Pasta não encontrada: {cwd}"));
    }

    let run_id = procs.next_run.fetch_add(1, Ordering::SeqCst) + 1;
    let script = write_script(&id, run_id, &cwd, &command)?;

    let pair = native_pty_system()
        .openpty(PtySize {
            rows: rows.max(5),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    #[cfg(windows)]
    let mut cmd = {
        let mut c = CommandBuilder::new("cmd.exe");
        c.args(["/d", "/c"]);
        c.arg(&script);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = CommandBuilder::new("sh");
        c.arg(&script);
        c
    };
    cmd.cwd(&cwd);

    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let job = Arc::new(Job::new().map_err(|e| e.to_string())?);
    let root_pid = child.process_id();
    if let Some(pid) = root_pid {
        if let Err(e) = job.assign_pid(pid) {
            eprintln!("could not put {id} in a job object: {e}");
        }
        if let Some(c) = tree::created(pid) {
            procs.tracked.lock().unwrap().insert(id.clone(), Tracked::from([(pid, c)]));
            procs.save_registry();
        }
    }

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    // Nobody types into these terminals, but the pseudo console itself asks where the
    // cursor is (ESC[6n) when it starts and waits for the answer, so we answer it.
    let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();
    let stopping = Arc::new(AtomicBool::new(false));

    let (log_writer, log_path, log_error) = match log.as_ref().map(LogWriter::create) {
        Some(Ok((w, path))) => (Some(w), Some(path.to_string_lossy().into_owned()), None),
        Some(Err(e)) => (None, None, Some(e)),
        None => (None, None, None),
    };
    let log_writer = Arc::new(Mutex::new(log_writer));

    procs.map.lock().unwrap().insert(
        id.clone(),
        Proc {
            run_id,
            master: Some(pair.master),
            job: job.clone(),
            killer,
            stopping: stopping.clone(),
            log_path: log_path.clone(),
            log: log_writer.clone(),
        },
    );

    // Watch the process tree every second, noting new descendants by PID.
    let exited = Arc::new(AtomicBool::new(false));
    {
        let procs = procs.clone();
        let id = id.clone();
        let exited = exited.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(1));
            if exited.load(Ordering::SeqCst) {
                break;
            }
            let Some(mut snap) = procs.tracked.lock().unwrap().get(&id).cloned() else { break };
            if tree::grow(&mut snap) {
                let mut all = procs.tracked.lock().unwrap();
                match all.get_mut(&id) {
                    Some(t) => *t = snap,
                    None => break,
                }
                drop(all);
                procs.save_registry();
            }
        });
    }

    // Output: read the pty until it closes.
    let (done_tx, done_rx) = mpsc::channel::<()>();
    {
        let app = app.clone();
        let id = id.clone();
        let log_writer = log_writer.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            let mut carry = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if buf[..n].windows(4).any(|w| w == b"\x1b[6n") {
                            let _ = writer.write_all(b"\x1b[1;1R");
                            let _ = writer.flush();
                        }
                        let data = decode(&mut carry, &buf[..n]);
                        if !data.is_empty() {
                            if let Some(w) = log_writer.lock().unwrap().as_mut() {
                                w.feed(&data);
                            }
                            let _ = app.emit("proc-output", OutputEvent { id: &id, run_id, data });
                        }
                    }
                }
            }
            let _ = done_tx.send(());
        });
    }

    // Exit: wait for the process, however it ends, then tell the window.
    std::thread::spawn(move || {
        let status = child.wait();
        exited.store(true, Ordering::SeqCst);
        // Let the last lines through, then close the pseudo console so the reader ends.
        std::thread::sleep(Duration::from_millis(250));
        let master = {
            let mut map = procs.map.lock().unwrap();
            map.get_mut(&id)
                .filter(|p| p.run_id == run_id)
                .and_then(|p| p.master.take())
        };
        drop(master);
        let _ = done_rx.recv_timeout(Duration::from_secs(3));
        // Anything the command left behind (watchers, orphaned servers) dies with it,
        // inside the job or not.
        procs.kill_tracked(&id);
        job.kill();
        {
            let mut map = procs.map.lock().unwrap();
            if map.get(&id).map(|p| p.run_id) == Some(run_id) {
                map.remove(&id);
            }
        }
        procs.tracked.lock().unwrap().remove(&id);
        procs.save_registry();
        let _ = std::fs::remove_file(&script);
        let code = status.ok().map(|s| s.exit_code());
        if let Some(mut w) = log_writer.lock().unwrap().take() {
            w.finish(code, stopping.load(Ordering::SeqCst));
        }
        let _ = app.emit(
            "proc-exit",
            ExitEvent {
                id,
                run_id,
                code,
                stopped: stopping.load(Ordering::SeqCst),
            },
        );
    });

    Ok(StartInfo {
        run_id,
        log_path,
        log_error,
    })
}

#[tauri::command]
pub fn stop_process(state: State<'_, Arc<Procs>>, id: String) -> Result<(), String> {
    let running = {
        let map = state.map.lock().unwrap();
        map.get(&id).map(|p| p.stopping.store(true, Ordering::SeqCst)).is_some()
    };
    if !running {
        return Ok(());
    }
    // The tree first, while parent links still exist; then the job and the root.
    state.kill_tracked(&id);
    let mut map = state.map.lock().unwrap();
    if let Some(p) = map.get_mut(&id) {
        p.job.kill();
        let _ = p.killer.kill();
    }
    Ok(())
}

#[tauri::command]
pub fn resize_all(state: State<'_, Arc<Procs>>, cols: u16, rows: u16) {
    let size = PtySize {
        rows: rows.max(5),
        cols: cols.max(20),
        pixel_width: 0,
        pixel_height: 0,
    };
    for p in state.map.lock().unwrap().values() {
        if let Some(m) = &p.master {
            if let Some(w) = p.log.lock().unwrap().as_mut() {
                w.resized();
            }
            let _ = m.resize(size);
        }
    }
}

#[tauri::command]
pub fn list_running(state: State<'_, Arc<Procs>>) -> Vec<RunningInfo> {
    state
        .map
        .lock()
        .unwrap()
        .iter()
        .map(|(id, p)| RunningInfo {
            id: id.clone(),
            run_id: p.run_id,
            log_path: p.log_path.clone(),
        })
        .collect()
}

/// Called when the app quits: nothing it started keeps running.
pub fn kill_all(procs: &Procs) {
    for p in procs.map.lock().unwrap().values() {
        p.stopping.store(true, Ordering::SeqCst);
    }
    let ids: Vec<String> = procs.tracked.lock().unwrap().keys().cloned().collect();
    for id in ids {
        procs.kill_tracked(&id);
    }
    for p in procs.map.lock().unwrap().values() {
        p.job.kill();
    }
    procs.tracked.lock().unwrap().clear();
    procs.save_registry();
}

#[cfg(test)]
mod tests {
    use super::decode;

    #[test]
    fn decode_keeps_split_characters() {
        let bytes = "ação".as_bytes();
        let mut carry = Vec::new();
        let a = decode(&mut carry, &bytes[..2]); // "a" + first byte of "ç"
        let b = decode(&mut carry, &bytes[2..]);
        assert_eq!(a + &b, "ação");
        assert!(carry.is_empty());
    }
}
