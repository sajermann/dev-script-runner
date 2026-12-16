//! Saves a command's output to disk, one file per play, when the user turned it on for
//! that package or command. Lines get the time they started arriving and lose every
//! terminal code (colors, cursor moves), so the file reads well in any editor.

use chrono::{DateTime, Local};
use serde::Deserialize;
use std::collections::VecDeque;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

/// How many recent lines are remembered to recognize a repaint.
const RECENT: usize = 400;

/// Texts come from the window, already in the user's language.
#[derive(Deserialize, Clone)]
pub struct LogTexts {
    pub stopped: String,
    pub exited: String,
    pub crashed: String,
    pub code: String,
}

#[derive(Deserialize, Clone)]
pub struct LogSpec {
    pub dir: String,
    /// Package and script, or the command's name: names the folder and the file.
    pub name: String,
    pub header: String,
    pub texts: LogTexts,
}

#[derive(PartialEq)]
enum Esc {
    None,
    Start,
    Csi,
    Osc,
    OscEnd,
    Charset,
}

pub struct LogWriter {
    out: BufWriter<File>,
    texts: LogTexts,
    line: String,
    line_at: Option<DateTime<Local>>,
    /// A carriage return was seen: the next text overwrites the line (progress bars).
    cr: bool,
    esc: Esc,
    csi: String,
    /// Lines written lately; after a resize the pseudo console sends its whole screen
    /// again, and those lines must not go to the file twice.
    recent: VecDeque<String>,
    repaint_until: Option<Instant>,
}

/// Turns a display name into something Windows accepts as a file name.
fn safe_name(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .take(80)
        .collect();
    let s = s.trim().trim_end_matches('.').trim().to_string();
    if s.is_empty() {
        "log".into()
    } else {
        s
    }
}

/// `<dir>\<name>\<name> 2026-12-16 14-30-05.log`
fn file_path(spec: &LogSpec, at: DateTime<Local>) -> PathBuf {
    let name = safe_name(&spec.name);
    Path::new(&spec.dir)
        .join(&name)
        .join(format!("{name} {}.log", at.format("%Y-%m-%d %H-%M-%S")))
}

impl LogWriter {
    pub fn create(spec: &LogSpec) -> Result<(Self, PathBuf), String> {
        if spec.dir.trim().is_empty() {
            return Err("pasta dos logs vazia".into());
        }
        let now = Local::now();
        let mut path = file_path(spec, now);
        let dir = path.parent().unwrap().to_path_buf();
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        // Two plays in the same second (restart): the second gets a suffix.
        let mut n = 2;
        while path.exists() {
            let stem = format!("{} {}", safe_name(&spec.name), now.format("%Y-%m-%d %H-%M-%S"));
            path = dir.join(format!("{stem} ({n}).log"));
            n += 1;
        }
        let file = File::create(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let mut w = LogWriter {
            out: BufWriter::new(file),
            texts: spec.texts.clone(),
            line: String::new(),
            line_at: None,
            cr: false,
            esc: Esc::None,
            csi: String::new(),
            recent: VecDeque::new(),
            repaint_until: None,
        };
        // UTF-8 BOM: Notepad and others then read accents right.
        let _ = w.out.write_all("\u{FEFF}".as_bytes());
        for l in spec.header.lines() {
            let _ = writeln!(w.out, "{l}");
        }
        let _ = writeln!(w.out, "{}", "─".repeat(60));
        let _ = w.out.flush();
        Ok((w, path))
    }

    fn end_line(&mut self) {
        let text = self.line.trim_end();
        // Blank lines and npm's spinner frames are noise, as in the group view.
        let repainting = self.repaint_until.is_some_and(|t| Instant::now() < t);
        let repeated = repainting && self.recent.iter().any(|l| l == text);
        if !repeated && !text.trim().is_empty() && !matches!(text.trim(), "|" | "/" | "\\" | "-") {
            let at = self.line_at.unwrap_or_else(Local::now);
            let _ = writeln!(self.out, "{}  {text}", at.format("%H:%M:%S"));
            if self.recent.len() == RECENT {
                self.recent.pop_front();
            }
            self.recent.push_back(text.to_string());
        }
        self.line.clear();
        self.line_at = None;
        self.cr = false;
    }

    fn push(&mut self, c: char) {
        if self.cr {
            self.line.clear();
            self.line_at = None;
            self.cr = false;
        }
        if self.line_at.is_none() {
            self.line_at = Some(Local::now());
        }
        self.line.push(c);
        if self.line.len() > 16_000 {
            self.end_line();
        }
    }

    pub fn feed(&mut self, data: &str) {
        for c in data.chars() {
            match self.esc {
                Esc::Start => {
                    self.esc = match c {
                        '[' => {
                            self.csi.clear();
                            Esc::Csi
                        }
                        ']' => Esc::Osc,
                        '(' | ')' | '*' | '+' => Esc::Charset,
                        _ => Esc::None,
                    };
                }
                Esc::Csi => {
                    if ('\u{40}'..='\u{7e}').contains(&c) {
                        self.esc = Esc::None;
                        // The pseudo console sometimes moves to the next row instead of
                        // sending a newline (same rule as the group view).
                        if matches!(c, 'H' | 'f' | 'E' | 'B') && !self.csi.starts_with('?') {
                            if !self.line.is_empty() {
                                self.end_line();
                            }
                        } else if c == 'K' && (self.csi == "2" || self.csi == "1") {
                            self.cr = true;
                        }
                    } else {
                        self.csi.push(c);
                    }
                }
                Esc::Osc => match c {
                    '\u{7}' => self.esc = Esc::None,
                    '\u{1b}' => self.esc = Esc::OscEnd,
                    _ => {}
                },
                Esc::OscEnd => self.esc = Esc::None,
                Esc::Charset => self.esc = Esc::None,
                Esc::None => match c {
                    '\u{1b}' => self.esc = Esc::Start,
                    '\n' => self.end_line(),
                    '\r' => self.cr = true,
                    '\u{8}' => {
                        self.line.pop();
                    }
                    '\t' => self.push('\t'),
                    c if c.is_control() => {}
                    c => self.push(c),
                },
            }
        }
        let _ = self.out.flush();
    }

    /// The terminal was resized: for a moment, lines already written are a repaint.
    pub fn resized(&mut self) {
        self.repaint_until = Some(Instant::now() + Duration::from_millis(1500));
    }

    /// Last line, then how it ended.
    pub fn finish(&mut self, code: Option<u32>, stopped: bool) {
        if !self.line.is_empty() {
            self.cr = false;
            self.end_line();
        }
        let how = if stopped {
            &self.texts.stopped
        } else if code == Some(0) {
            &self.texts.exited
        } else {
            &self.texts.crashed
        };
        let code = code.map(|c| c.to_string()).unwrap_or_else(|| "?".into());
        let _ = writeln!(self.out, "{}", "─".repeat(60));
        let _ = writeln!(
            self.out,
            "{}  {how} ({} {code})",
            Local::now().format("%Y-%m-%d %H:%M:%S"),
            self.texts.code
        );
        let _ = self.out.flush();
    }
}

/// A file this app wrote: `<name> YYYY-MM-DD HH-MM-SS.log` or with ` (n)` before `.log`.
fn is_ours(file_name: &str) -> bool {
    let Some(stem) = file_name.strip_suffix(".log") else { return false };
    let stem = match stem.rfind(" (") {
        Some(i) if stem.ends_with(')') && stem[i + 2..stem.len() - 1].chars().all(|c| c.is_ascii_digit()) => &stem[..i],
        _ => stem,
    };
    if stem.len() < 20 || !stem.is_char_boundary(stem.len() - 20) {
        return false;
    }
    let (rest, stamp) = stem.split_at(stem.len() - 20); // " 2026-12-16 14-30-05"
    !rest.is_empty()
        && stamp.chars().enumerate().all(|(i, c)| match i {
            0 | 11 => c == ' ',
            5 | 8 | 14 | 17 => c == '-',
            _ => c.is_ascii_digit(),
        })
}

/// Deletes the logs older than `days` that this app made: only `.log` files with our name
/// pattern, one folder down. Empty folders left behind go too.
#[tauri::command]
pub fn cleanup_logs(dir: String, days: u64) -> Result<u32, String> {
    if days == 0 {
        return Ok(0);
    }
    let limit = SystemTime::now()
        .checked_sub(Duration::from_secs(days * 24 * 3600))
        .ok_or("data inválida")?;
    let mut removed = 0;
    let Ok(folders) = std::fs::read_dir(&dir) else { return Ok(0) };
    for folder in folders.flatten() {
        let folder = folder.path();
        if !folder.is_dir() {
            continue;
        }
        let Ok(files) = std::fs::read_dir(&folder) else { continue };
        for f in files.flatten() {
            let path = f.path();
            let name = f.file_name().to_string_lossy().into_owned();
            let old = f
                .metadata()
                .and_then(|m| m.modified())
                .map(|m| m < limit)
                .unwrap_or(false);
            if path.is_file() && is_ours(&name) && old && std::fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
        // Only succeeds when the folder is empty.
        let _ = std::fs::remove_dir(&folder);
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(safe_name("api: dev/test"), "api_ dev_test");
        assert!(is_ours("api - dev 2026-12-16 14-30-05.log"));
        assert!(is_ours("api - dev 2026-12-16 14-30-05 (2).log"));
        assert!(!is_ours("server.log"));
        assert!(!is_ours("2026-12-16 14-30-05.log"));
    }

    #[test]
    fn writes_clean_lines() {
        let dir = std::env::temp_dir().join(format!("dsr-log-test-{}", std::process::id()));
        let texts = LogTexts { stopped: "parado".into(), exited: "terminou".into(), crashed: "morreu".into(), code: "código".into() };
        let spec = LogSpec { dir: dir.to_string_lossy().into(), name: "api: dev".into(), header: "api › dev".into(), texts };
        let (mut w, path) = LogWriter::create(&spec).unwrap();
        // colors, a split escape, a progress bar redrawn with \r, a cursor move as newline
        w.feed("\x1b[32mpronto\x1b[0m em 3\x1b[");
        w.feed("1mms\x1b[0m\r\n10%\r50%\r100%\r\nação\x1b[5;1Hfim");
        // a resize: the screen comes again and is not written twice
        w.resized();
        w.feed("\x1b[H\x1b[K\r\npronto em 3ms\x1b[K\r\nação\x1b[K\r\n");
        w.finish(Some(0), false);
        drop(w);
        let text = std::fs::read_to_string(&path).unwrap();
        let body: Vec<&str> = text.lines().skip(2).map(|l| l.get(10..).unwrap_or(l)).collect();
        assert_eq!(&body[..4], &["pronto em 3ms", "100%", "ação", "fim"]);
        assert!(text.contains("terminou (código 0)"));
        assert_eq!(text.matches("pronto em 3ms").count(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }
}
