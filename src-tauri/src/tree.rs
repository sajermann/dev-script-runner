//! Process tree by PID, as a second net under the Job Object.
//!
//! Some programs leave the job on their own: Microsoft Store apps (the Python Install Manager's
//! `python`, for example) are started by Windows inside their own package job. To still stop them,
//! the app notes every descendant of a command while it runs, each with its creation time, and
//! kills that list. The creation time makes sure a PID Windows has reused is never touched.

use std::collections::{HashMap, HashSet};

/// pid -> creation time (FILETIME as u64).
pub type Tracked = HashMap<u32, u64>;

#[cfg(windows)]
mod imp {
    use super::Tracked;
    use std::collections::{HashMap, HashSet};
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };

    /// parent pid -> child pids, for every process right now.
    pub fn children_map() -> HashMap<u32, Vec<u32>> {
        let mut map: HashMap<u32, Vec<u32>> = HashMap::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return map;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    if entry.th32ProcessID != 0 {
                        map.entry(entry.th32ParentProcessID).or_default().push(entry.th32ProcessID);
                    }
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
        map
    }

    pub fn created(pid: u32) -> Option<u64> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
            let (mut c, mut e, mut k, mut u) = (zero, zero, zero, zero);
            let ok = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u);
            CloseHandle(h);
            (ok != 0).then(|| ((c.dwHighDateTime as u64) << 32) | c.dwLowDateTime as u64)
        }
    }

    /// Kills the process only if it is still the same one (same creation time).
    pub fn kill(pid: u32, created_at: u64) {
        unsafe {
            let h = OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return;
            }
            let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
            let (mut c, mut e, mut k, mut u) = (zero, zero, zero, zero);
            if GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u) != 0
                && (((c.dwHighDateTime as u64) << 32) | c.dwLowDateTime as u64) == created_at
            {
                TerminateProcess(h, 1);
            }
            CloseHandle(h);
        }
    }

    /// Every living descendant of the tracked processes, including ones found just now.
    /// A child must have been created after its parent, so a reused parent PID is not followed.
    pub fn expand(tracked: &Tracked) -> Tracked {
        let children = children_map();
        let mut out = Tracked::new();
        let mut queue: Vec<(u32, u64)> = tracked.iter().map(|(p, c)| (*p, *c)).collect();
        let mut seen: HashSet<u32> = HashSet::new();
        while let Some((pid, parent_created)) = queue.pop() {
            if !seen.insert(pid) {
                continue;
            }
            if let Some(kids) = children.get(&pid) {
                for &kid in kids {
                    if let Some(c) = created(kid) {
                        if c >= parent_created && !tracked.contains_key(&kid) {
                            out.insert(kid, c);
                            queue.push((kid, c));
                        }
                    }
                }
            }
        }
        out
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Tracked;
    pub fn created(_pid: u32) -> Option<u64> {
        None
    }
    pub fn kill(_pid: u32, _created_at: u64) {}
    pub fn expand(_tracked: &Tracked) -> Tracked {
        Tracked::new()
    }
}

pub use imp::{created, expand};

/// Kills the tracked processes and everything they started since the last look.
/// The descendants are listed before anything dies, while the parent links still exist.
pub fn kill_tree(tracked: &Tracked) {
    let mut all = tracked.clone();
    all.extend(expand(tracked));
    let mut done: HashSet<u32> = HashSet::new();
    for (pid, created_at) in all {
        if done.insert(pid) {
            imp::kill(pid, created_at);
        }
    }
}

/// Adds new descendants to `tracked` and drops the ones that ended; returns true on any change.
pub fn grow(tracked: &mut Tracked) -> bool {
    let found = expand(tracked);
    let before = tracked.len();
    tracked.extend(found);
    let grew = tracked.len() != before;
    // Their children were already noted, so ended processes are not needed any more.
    let alive_before = tracked.len();
    tracked.retain(|pid, c| created(*pid) == Some(*c));
    grew || tracked.len() != alive_before
}
