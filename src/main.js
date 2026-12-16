import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog, ask, message } from "@tauri-apps/plugin-dialog";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { t, getLang, setLang, locale, applyStatic, LANGS, systemLang, langName } from "./i18n.js";
import { createStamper, GUTTER, STAMP_W, grayTime } from "./stamp.js";
// Alias for places where a local variable named `t` (a target) hides the function.
const tr = t;

// ---------- State ----------

/**
 * Saved to config.json. Targets are addressed as "s:<pkgId>:<script>" or "c:<cmdId>".
 * version: CONFIG_VERSION (a file without it is version 0). Changing this shape means a new version and a
 *          step in CONFIG_MIGRATIONS, so files saved by older versions of the app still open.
 * packages: [{ id, path, name (from package.json), label? (name the user gave), saveLog? }]
 * commands: [{ id, name, cwd, command, saveLog? }]
 * settings: { lang?: "pt" | "en" (absent = system), theme: "system" | "light" | "dark", sidebarWidth?: number,
 *             historyLines?: number, logDir?: string, logRetentionDays?: number }
 */
let config = { packages: [], commands: [], groups: [], settings: {} };
/** pkgId -> { name, dir, manager, scripts:[{name, command}] } or { error } */
const pkgInfo = {};
/** targetId -> { state: running|stopped|exited|crashed, code, at, runId } */
const status = {};
/** targetId -> raw terminal output (replayed when the view opens) */
const rawBuf = {};
/** targetId -> number of line breaks in rawBuf (the history limit counts lines). */
const rawLines = {};
/** targetId -> stamper that adds the arrival time to each line (see stamp.js). */
const stampers = {};
/** Cleaned lines from every process, in arrival order, for group views. */
const lines = [];
const partial = {};
const partialAt = {};
/** targetId -> colors still active at the end of its last line (carried to the next one). */
const sgrCarry = {};
/** targetId -> last lines seen and until when a repaint is expected (after a resize). */
const recentLines = {};
const repaintUntil = {};
const RECENT_LINES = 400;
const restartAfterExit = new Set();
const collapsed = new Set();
/** { kind: "target" | "group", id } */
let view = null;
/** "terminal" or "info" (package.json / command details); only targets have the info tab. */
let tab = "terminal";

// History kept per terminal, in lines (Settings). The byte cap only guards against
// programs that redraw one line forever without ever sending a newline.
const HISTORY_DEFAULT = 20_000;
const HISTORY_CHOICES = [5_000, 10_000, 20_000, 50_000, 100_000];
const CHARS_PER_LINE = 150;
const historyLines = () => (HISTORY_CHOICES.includes(config.settings?.historyLines) ? config.settings.historyLines : HISTORY_DEFAULT);
const COLORS = [36, 32, 35, 33, 34, 96, 92, 95, 93, 94, 31];

const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => new Date();
const hhmm = (d) => d.toLocaleTimeString(locale());

// ---------- DOM helper ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const $ = (id) => document.getElementById(id);

// ---------- Button icons (Lucide-style, our own static markup) ----------

const ICONS = {
  play: '<svg viewBox="0 0 24 24" class="fill"><path d="M7 4.5v15l12-7.5z" /></svg>',
  stop: '<svg viewBox="0 0 24 24" class="fill"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>',
  restart: '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>',
  clear: '<svg viewBox="0 0 24 24"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" /><path d="M22 21H7" /><path d="m5 11 9 9" /></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z" /><path d="m15 5 4 4" /></svg>',
  cancel: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M10 13H8" /><path d="M16 17H8" /><path d="M16 13h-2" /></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></svg>',
};

function icon(name) {
  const tpl = document.createElement("template");
  tpl.innerHTML = ICONS[name];
  return tpl.content.firstElementChild;
}
/** Text button with an icon in front: btn("play", t("btn.start"), { onclick }). */
const btn = (name, label, props = {}) =>
  h("button", { ...props, class: `with-icon ${props.class || ""}`.trim() }, icon(name), h("span", {}, label));
// form.name is the form's own name, so fields are looked up explicitly.
const field = (form, name) => form.querySelector(`[name="${name}"]`);

// ---------- Terminal ----------

const term = new Terminal({
  disableStdin: true,
  allowProposedApi: true, // search highlights use decorations
  cursorBlink: false,
  cursorStyle: "bar",
  cursorInactiveStyle: "none",
  convertEol: false,
  scrollback: HISTORY_DEFAULT,
  fontFamily: "'Cascadia Mono', Consolas, 'Courier New', monospace",
  fontSize: 13,
});
const fit = new FitAddon();
term.loadAddon(fit);
const HIGHLIGHT_LIMIT = 1000;
const search = new SearchAddon({ highlightLimit: HIGHLIGHT_LIMIT });
term.loadAddon(search);
term.open($("terminal"));

async function copySelection() {
  const sel = term.getSelection();
  if (sel) await navigator.clipboard.writeText(sel);
  return !!sel;
}

// Read-only terminal: Ctrl+C copies, never kills anything.
term.attachCustomKeyEventHandler((e) => {
  if (e.type !== "keydown") return false;
  const key = e.key.toLowerCase();
  if (e.ctrlKey && (key === "c" || key === "insert")) {
    copySelection();
    return false;
  }
  if (e.ctrlKey && key === "a") {
    term.selectAll();
    return false;
  }
  return false;
});
$("terminal").addEventListener("contextmenu", async (e) => {
  e.preventDefault();
  await copySelection();
  term.clearSelection();
});

let resizeTimer;
let sentSize = "";
function refit() {
  try {
    fit.fit();
  } catch {
    return;
  }
  // Only tell the processes when the size really changed: every resize makes the
  // pseudo console repaint its screen, which would repeat lines in the output.
  const size = `${term.cols}x${term.rows}`;
  if (size === sentSize) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    sentSize = size;
    // Processes that already printed something repaint it now: no new times for that.
    // One that just started is printing new lines, so it keeps its times.
    for (const [tid, st] of Object.entries(status)) {
      if (st.state !== "running" || Date.now() - st.startedMs < 2000) continue;
      repaintUntil[tid] = Date.now() + 1500;
      (stampers[tid] ||= createStamper()).hold(600);
    }
    invoke("resize_all", { cols: ptyCols(), rows: term.rows }).catch(() => {});
  }, 150);
}
new ResizeObserver(refit).observe($("term-wrap"));

// ---------- Targets ----------

function scriptCommand(info, script) {
  return `${info.manager} run "${script}"`;
}

/** Everything needed to run and show one target. */
function getTarget(tid) {
  if (tid.startsWith("s:")) {
    const [, pkgId, ...rest] = tid.split(":");
    const script = rest.join(":");
    const pkg = config.packages.find((p) => p.id === pkgId);
    if (!pkg) return null;
    const info = pkgInfo[pkgId];
    const pkgName = pkg.label || info?.name || pkg.name || t("view.package");
    const exists = !!info?.scripts?.some((s) => s.name === script);
    return {
      id: tid,
      label: `${pkgName} › ${script}`,
      short: `${pkgName}:${script}`,
      cwd: info?.dir,
      command: info && !info.error ? scriptCommand(info, script) : null,
      exists,
      saveLog: !!pkg.saveLog,
      logName: `${pkgName} - ${script}`,
    };
  }
  if (tid.startsWith("c:")) {
    const cmd = config.commands.find((c) => c.id === tid.slice(2));
    if (!cmd) return null;
    return { id: tid, label: cmd.name, short: cmd.name, cwd: cmd.cwd, command: cmd.command, exists: true, saveLog: !!cmd.saveLog, logName: cmd.name };
  }
  return null;
}

const isRunning = (tid) => status[tid]?.state === "running";

function allTargetIds() {
  const ids = [];
  for (const p of config.packages) for (const s of pkgInfo[p.id]?.scripts || []) ids.push(`s:${p.id}:${s.name}`);
  for (const c of config.commands) ids.push(`c:${c.id}`);
  return ids;
}

// ---------- Output buffers ----------

/** Columns the pseudo console gets: the terminal minus the time gutter. */
const ptyCols = () => Math.max(20, term.cols - STAMP_W);

function stamped(tid, data, at) {
  return (stampers[tid] ||= createStamper())(data, at);
}

function countBreaks(s) {
  let n = 0;
  for (let i = s.indexOf("\n"); i !== -1; i = s.indexOf("\n", i + 1)) n++;
  return n;
}

function appendRaw(tid, data) {
  let buf = (rawBuf[tid] || "") + data;
  let count = (rawLines[tid] || 0) + countBreaks(data);
  const max = historyLines();
  // Trimmed in steps (a fifth over the limit), always at a line start, so no escape
  // sequence is cut in half.
  if (count > max * 1.2) {
    let cut = -1;
    for (let k = count - max; k > 0; k--) cut = buf.indexOf("\n", cut + 1);
    buf = buf.slice(cut + 1);
    count = max;
  }
  const maxChars = max * CHARS_PER_LINE;
  if (buf.length > maxChars * 1.2) {
    const cut = buf.indexOf("\n", buf.length - maxChars);
    buf = buf.slice(cut === -1 ? buf.length - maxChars : cut + 1);
    count = countBreaks(buf);
  }
  rawBuf[tid] = buf;
  rawLines[tid] = count;
}

/** Strips cursor movement and screen clears, keeping colors, so lines can be interleaved. */
function cleanLine(l) {
  l = l.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, ""); // OSC (window title...)
  l = l.replace(/\x1b\[[0-9;?]*[@-ln-~]/g, ""); // CSI except SGR (m)
  l = l.replace(/\x1b[()][0-9A-Za-z]|\x1b[=>78]/g, "");
  if (l.includes("\r")) {
    const segs = l.split("\r").filter((s) => s.length);
    l = segs.length ? segs[segs.length - 1] : "";
  }
  return l;
}

/**
 * Each group line starts with no color, but a program (or the pseudo console, which skips
 * codes that did not change) may set a color on one line and keep using it on the next.
 * So the colors active at the end of a line are put at the start of that program's next one.
 */
function carryColors(tid, line) {
  const out = (sgrCarry[tid] || "") + line;
  let state = sgrCarry[tid] || "";
  for (const m of line.matchAll(/\x1b\[([0-9;]*)m/g)) {
    const params = m[1];
    if (params === "" || params === "0") state = "";
    else if (params.startsWith("0;")) state = `\x1b[${params.slice(2)}m`;
    else state += m[0];
  }
  // Only the last few codes matter; a long chain would just grow.
  const codes = state.match(/\x1b\[[0-9;]*m/g) || [];
  sgrCarry[tid] = codes.slice(-8).join("");
  return out;
}

function pushLine(tid, line, at = now()) {
  // In a mixed view blank lines and npm's spinner frames are only noise.
  const visible = line.replace(/\x1b\[[0-9;]*m/g, "").trim();
  if (visible === "" || /^[|/\\-]$/.test(visible)) return;
  // After a resize the pseudo console sends its screen again: lines just seen are skipped.
  const recent = (recentLines[tid] ||= []);
  const repainting = Date.now() < (repaintUntil[tid] || 0);
  if (repainting && recent.includes(visible)) return;
  // Not seen before but part of a repaint (after a page reload): its time is unknown.
  if (repainting) at = null;
  recent.push(visible);
  if (recent.length > RECENT_LINES) recent.shift();
  const entry = { t: tid, s: line, at };
  lines.push(entry);
  const max = historyLines();
  if (lines.length > max * 1.2) lines.splice(0, lines.length - max);
  if (view?.kind === "group") {
    const g = config.groups.find((x) => x.id === view.id);
    if (g?.members.includes(tid)) term.write(groupLine(g, entry));
  }
}

function feedLines(tid, data, at) {
  // The pseudo console sometimes moves the cursor to the next row instead of
  // sending a newline; without this, two lines would be glued together.
  data = data.replace(/\x1b\[\d*(;\d*)?[HfEB]/g, "\n");
  const parts = ((partial[tid] || "") + data).split("\n");
  // A line carries the time its first piece arrived.
  let lineAt = partial[tid] ? partialAt[tid] || at : at;
  partial[tid] = parts.pop();
  if (partial[tid].length > 8000) {
    parts.push(partial[tid]);
    partial[tid] = "";
  }
  for (const p of parts) {
    pushLine(tid, carryColors(tid, cleanLine(p)), lineAt);
    lineAt = at;
  }
  partialAt[tid] = parts.length ? at : lineAt;
}

function flushPartial(tid) {
  if (partial[tid]) {
    pushLine(tid, carryColors(tid, cleanLine(partial[tid])), partialAt[tid]);
    partial[tid] = "";
  }
}

function groupLine(g, entry) {
  const idx = g.members.indexOf(entry.t);
  const color = COLORS[idx % COLORS.length];
  const name = getTarget(entry.t)?.short || "?";
  return `${grayTime(entry.at)}\x1b[${color}m[${name}]\x1b[0m ${entry.s}\x1b[0m\r\n`;
}

/** A gray marker line, written to both the raw buffer and the group lines. */
function note(tid, text, color = 90) {
  const msg = `\x1b[${color}m── ${text} ──\x1b[0m`;
  flushPartial(tid);
  const raw = stamped(tid, `\r\n${msg}\r\n`, now());
  appendRaw(tid, raw);
  if (view?.kind === "target" && view.id === tid) term.write(raw);
  pushLine(tid, msg);
}

// ---------- Run / stop ----------

async function startTarget(tid) {
  if (isRunning(tid)) return;
  const t = getTarget(tid);
  if (!t || !t.exists || !t.command) {
    if (t) note(tid, tr("note.cannotStart"), 31);
    return;
  }
  const startedAt = now();
  // startedMs only for runs started in this page: after a reload they count as old.
  status[tid] = { state: "running", at: startedAt, runId: null, startedMs: Date.now() };
  stampers[tid] = createStamper(); // a new run starts on a clean line
  recentLines[tid] = [];
  sgrCarry[tid] = "";
  note(tid, `${t.command}   (${t.cwd})`, 90);
  render();
  try {
    refit();
    const run = await invoke("start_process", {
      id: tid,
      cwd: t.cwd,
      command: t.command,
      cols: ptyCols(),
      rows: term.rows,
      log: t.saveLog ? logSpec(t, startedAt) : null,
    });
    if (status[tid]?.state === "running" && status[tid].runId == null) {
      status[tid].runId = run.runId;
      status[tid].logPath = run.logPath;
    }
    if (run.logPath) note(tid, tr("note.logging", { path: run.logPath }), 90);
    if (run.logError) note(tid, tr("note.logFailed", { err: run.logError }), 33);
  } catch (err) {
    status[tid] = { state: "crashed", at: now(), code: null };
    note(tid, tr("note.startFailed", { err }), 31);
  }
  render();
}

async function stopTarget(tid) {
  if (!isRunning(tid)) return;
  await invoke("stop_process", { id: tid });
}

async function restartTarget(tid) {
  if (isRunning(tid)) {
    restartAfterExit.add(tid);
    await stopTarget(tid);
  } else {
    await startTarget(tid);
  }
}

const groupById = (gid) => config.groups.find((g) => g.id === gid);

async function startGroup(gid) {
  for (const tid of groupById(gid)?.members || []) await startTarget(tid);
}
async function stopGroup(gid) {
  for (const tid of groupById(gid)?.members || []) await stopTarget(tid);
}
async function restartGroup(gid) {
  for (const tid of groupById(gid)?.members || []) await restartTarget(tid);
}

// ---------- Events from the backend ----------

listen("proc-output", ({ payload }) => {
  const { id, data } = payload;
  const at = now();
  const out = stamped(id, data, at);
  appendRaw(id, out);
  feedLines(id, data, at);
  if (view?.kind === "target" && view.id === id) term.write(out);
});

listen("proc-exit", ({ payload }) => {
  const { id, runId, code, stopped } = payload;
  const st = status[id];
  if (st && st.runId != null && st.runId !== runId) return; // exit of an older run
  const at = now();
  const logPath = st?.logPath;
  if (stopped) {
    status[id] = { state: "stopped", at, code };
    note(id, tr("note.stopped", { time: hhmm(at) }), 90);
  } else if (code === 0) {
    status[id] = { state: "exited", at, code };
    note(id, tr("note.exited", { time: hhmm(at) }), 34);
  } else {
    status[id] = { state: "crashed", at, code };
    note(id, tr("note.crashed", { time: hhmm(at), code: code ?? "?" }), 31);
  }
  if (logPath) status[id].logPath = logPath;
  render();
  if (restartAfterExit.delete(id)) startTarget(id);
});

// ---------- Views ----------

function openView(next) {
  view = next;
  closeFind(false);
  term.reset();
  if (view.kind === "target") {
    // The buffer may start at any line: the cursor goes past the time gutter first.
    term.write(GUTTER + (rawBuf[view.id] || ""));
  } else {
    const g = groupById(view.id);
    if (g) {
      const out = [];
      for (const e of lines) if (g.members.includes(e.t)) out.push(groupLine(g, e));
      term.write(out.join(""));
    }
  }
  render();
  term.focus();
}

function statusText(tid) {
  const st = status[tid];
  if (!st) return [t("status.idle"), ""];
  const time = hhmm(st.at);
  if (st.state === "running") return [t("status.running", { time }), "running"];
  if (st.state === "stopped") return [t("status.stopped", { time }), ""];
  if (st.state === "exited") return [t("status.exited", { time }), ""];
  return [t("status.crashed", { time }) + (st.code != null ? t("status.code", { code: st.code }) : ""), "crashed"];
}

function dotFor(tid) {
  return h("span", { class: `dot ${status[tid]?.state || ""}` });
}

function groupState(g) {
  const running = g.members.filter(isRunning).length;
  const crashed = g.members.some((m) => status[m]?.state === "crashed");
  let cls = "";
  if (running && running === g.members.length) cls = "running";
  else if (running) cls = "partial";
  else if (crashed) cls = "crashed";
  return { running, total: g.members.length, cls };
}

function clearOutput() {
  if (!view) return;
  closeFind(false);
  if (view.kind === "target") {
    rawBuf[view.id] = "";
    rawLines[view.id] = 0;
  }
  else {
    const g = groupById(view.id);
    for (let i = lines.length - 1; i >= 0; i--) if (g?.members.includes(lines[i].t)) lines.splice(i, 1);
  }
  term.reset();
  if (view.kind === "target") term.write(GUTTER);
}

// ---------- Find in terminal ----------
// The search addon looks at the whole xterm buffer: the visible rows and all the scrollback.

let findCase = false;
let findResult = { index: -1, count: 0 };

const findAvailable = () => !!view && (view.kind === "group" || tab === "terminal");

function findOptions(incremental = false) {
  const css = getComputedStyle(document.documentElement);
  const amber = css.getPropertyValue("--amber").trim();
  const blue = css.getPropertyValue("--blue").trim();
  return {
    caseSensitive: findCase,
    incremental,
    decorations: {
      matchBackground: amber + "55",
      matchOverviewRuler: amber,
      activeMatchBackground: blue + "99",
      activeMatchBorder: blue,
      activeMatchColorOverviewRuler: blue,
    },
  };
}

function renderFindCount() {
  const input = $("find-input");
  const { index, count } = findResult;
  const empty = !input.value;
  input.classList.toggle("none", !empty && count === 0);
  $("find-count").textContent = empty
    ? ""
    : count === 0
      ? t("find.none")
      : index < 0
        ? t("find.many", { n: count })
        : t("find.count", { i: index + 1, n: count >= HIGHLIGHT_LIMIT ? `${count}+` : count });
}

search.onDidChangeResults(({ resultIndex, resultCount }) => {
  findResult = { index: resultIndex, count: resultCount };
  renderFindCount();
});

function runFind(dir = "next", incremental = false) {
  const q = $("find-input").value;
  if (!q) {
    search.clearDecorations();
    findResult = { index: -1, count: 0 };
    renderFindCount();
    return;
  }
  const opts = findOptions(incremental);
  dir === "prev" ? search.findPrevious(q, opts) : search.findNext(q, opts);
}

function openFind() {
  if (!findAvailable()) return;
  const bar = $("find-bar");
  const input = $("find-input");
  bar.hidden = false;
  // Selected text in the terminal becomes the search, like in VS Code.
  const sel = term.getSelection();
  if (sel && !sel.includes("\n")) input.value = sel;
  input.focus();
  input.select();
  if (input.value) runFind("next", true);
}

function closeFind(focusTerm = true) {
  if ($("find-bar").hidden) return;
  $("find-bar").hidden = true;
  search.clearDecorations();
  term.clearSelection();
  findResult = { index: -1, count: 0 };
  if (focusTerm) term.focus();
}

$("find-input").addEventListener("input", () => runFind("next", true));
$("find-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runFind(e.shiftKey ? "prev" : "next");
  } else if (e.key === "Escape") {
    e.preventDefault();
    closeFind();
  }
});
$("find-next").addEventListener("click", () => runFind("next"));
$("find-prev").addEventListener("click", () => runFind("prev"));
$("find-close").addEventListener("click", () => closeFind());
$("find-case").addEventListener("click", () => {
  findCase = !findCase;
  $("find-case").classList.toggle("on", findCase);
  runFind("next", true);
  $("find-input").focus();
});

function copyAll() {
  term.selectAll();
  copySelection();
  term.clearSelection();
}

function renderHeader() {
  const title = $("view-title");
  const st = $("view-status");
  const members = $("view-members");
  const actions = $("view-actions");
  members.replaceChildren();
  actions.replaceChildren();
  st.className = "";
  $("empty").style.display = view ? "none" : "flex";

  renderTabs();
  if (!view) {
    title.textContent = t("view.none");
    st.textContent = "";
    return;
  }

  const tools = [
    btn("search", t("btn.find"), { onclick: openFind, title: t("btn.findTitle") }),
    btn("clear", t("btn.clear"), { onclick: clearOutput, title: t("btn.clearTitle") }),
    btn("copy", t("btn.copyAll"), { onclick: copyAll, title: t("btn.copyAllTitle") }),
  ];

  if (view.kind === "target") {
    const target = getTarget(view.id);
    if (!target) {
      view = null;
      return renderHeader();
    }
    title.textContent = target.label;
    const [text, cls] = statusText(view.id);
    st.textContent = target.command ? `${text}  ·  ${target.command}` : text;
    st.className = cls;
    const running = isRunning(view.id);
    actions.append(
      running
        ? btn("stop", t("btn.stop"), { class: "danger", onclick: () => stopTarget(view.id) })
        : btn("play", t("btn.start"), { class: "primary", onclick: () => startTarget(view.id), disabled: !target.exists }),
      btn("restart", t("btn.restart"), { onclick: () => restartTarget(view.id), disabled: !target.exists }),
      ...(status[view.id]?.logPath ? [logButton(view.id)] : []),
      ...(tab === "terminal" ? tools : []),
    );
    return;
  }

  const g = groupById(view.id);
  if (!g) {
    view = null;
    return renderHeader();
  }
  const gs = groupState(g);
  title.textContent = g.name;
  st.textContent = t("view.groupRunning", { running: gs.running, total: gs.total });
  st.className = gs.cls === "running" ? "running" : gs.cls === "crashed" || (gs.running && gs.cls === "partial") ? "crashed" : "";
  for (const tid of g.members) {
    const target = getTarget(tid);
    members.append(
      h(
        "span",
        { class: "chip", title: t("view.openOnly"), onclick: () => openView({ kind: "target", id: tid }) },
        dotFor(tid),
        target ? target.short : t("view.removed"),
      ),
    );
  }
  // append() would write a skipped button (null) as the text "null".
  const buttons = [
    gs.running && btn("stop", t("btn.stopAll"), { class: "danger", onclick: () => stopGroup(g.id) }),
    gs.running < gs.total &&
      btn("play", gs.running ? t("btn.startStopped") : t("btn.startAll"), { class: "primary", onclick: () => startGroup(g.id) }),
    btn("restart", t("btn.restart"), { onclick: () => restartGroup(g.id) }),
    ...tools,
  ];
  actions.append(...buttons.filter(Boolean));
}

// ---------- Tabs: Terminal / package.json ----------

function renderTabs() {
  const tabs = $("tabs");
  tabs.replaceChildren();
  const isTarget = view?.kind === "target";
  const showInfo = isTarget && tab === "info";
  $("info").style.display = showInfo ? "block" : "none";
  // visibility, not display: the terminal keeps its size and keeps receiving output.
  $("terminal").style.visibility = showInfo ? "hidden" : "visible";
  if (!isTarget) return;
  const button = (key, label) =>
    h(
      "button",
      {
        class: tab === key ? "active" : "",
        onclick: () => {
          tab = key;
          if (key !== "terminal") closeFind(false);
          render();
          if (key === "terminal") {
            refit();
            term.focus();
          }
        },
      },
      label,
    );
  tabs.append(button("terminal", t("tab.terminal")), button("info", view.id.startsWith("s:") ? "package.json" : t("tab.command")));
  if (showInfo) renderInfo();
}

const section = (heading, ...body) => h("section", {}, h("h3", {}, heading), ...body);
const kv = (pairs) =>
  h("div", { class: "kv" }, pairs.flatMap(([k, v]) => [h("div", { class: "k" }, k), h("div", { class: "v" }, v)]));

/**
 * JSON formatted and colored like VS Code (Dark+): 2-space indent, line numbers,
 * brackets colored by depth. Built from text nodes, so nothing in the file is read as HTML.
 */
function renderJson(text) {
  let pretty = text;
  try {
    pretty = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // Not valid JSON: show it as it is.
  }
  const BRACKETS = ["j-b0", "j-b1", "j-b2"];
  const token = /("(?:\\.|[^\\"])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\]]/g;
  let depth = 0;
  const lines = pretty.split("\n").map((line, i) => {
    const code = h("span", { class: "j-code" });
    let last = 0;
    for (const m of line.matchAll(token)) {
      if (m.index > last) code.append(line.slice(last, m.index));
      const t = m[0];
      if (m[1]) {
        code.append(h("span", { class: m[2] ? "j-key" : "j-str" }, m[1]));
        if (m[2]) code.append(m[2]);
      } else if (m[3]) {
        code.append(h("span", { class: "j-lit" }, t));
      } else if ("{[".includes(t)) {
        code.append(h("span", { class: BRACKETS[depth % 3] }, t));
        depth++;
      } else if ("}]".includes(t)) {
        depth = Math.max(0, depth - 1);
        code.append(h("span", { class: BRACKETS[depth % 3] }, t));
      } else {
        code.append(h("span", { class: "j-num" }, t));
      }
      last = m.index + t.length;
    }
    code.append(line.slice(last));
    return h("div", { class: "j-line" }, h("span", { class: "j-ln" }, i + 1), code);
  });
  return h("div", { class: "json" }, lines);
}

function renderInfo() {
  const box = $("info");
  const scroll = box.scrollTop;
  box.replaceChildren();
  const tid = view.id;
  const target = getTarget(tid);

  if (tid.startsWith("s:")) {
    const [, pkgId, ...rest] = tid.split(":");
    const script = rest.join(":");
    const pkg = config.packages.find((p) => p.id === pkgId);
    const info = pkgInfo[pkgId] || {};
    const reread = h(
      "button",
      {
        onclick: async () => {
          await refreshPackage(pkg);
          const ok = $("reread-ok");
          if (ok) ok.textContent = pkgInfo[pkgId]?.error ? "" : t("info.rereadOk");
        },
      },
      t("info.reread"),
    );
    box.append(
      section(
        t("info.file"),
        kv([
          [t("info.path"), pkg.path],
          [t("info.readAt"), info.readAt ? hhmm(info.readAt) : "—"],
          [t("info.manager"), info.manager ? t("info.managerBy", { m: info.manager }) : "—"],
        ]),
        h("div", { class: "row" }, reread, h("span", { class: "fresh", id: "reread-ok" })),
      ),
    );
    if (info.error) {
      box.append(section(t("info.readError"), h("div", { class: "err" }, info.error)));
    } else {
      const current = info.scripts?.find((s) => s.name === script);
      box.append(
        section(
          t("info.thisScript"),
          kv([
            [t("info.name"), script],
            [t("info.inPackage"), current ? current.command : t("info.notInFile")],
            [t("info.runs"), target?.command || "—"],
            [t("info.inFolder"), info.dir || "—"],
          ]),
        ),
        section(
          t("info.scriptsFound", { n: info.scripts?.length || 0 }),
          h(
            "table",
            {},
            (info.scripts || []).map((s) =>
              h(
                "tr",
                { class: s.name === script ? "current" : "", title: t("info.openScript"), style: "cursor:pointer", onclick: () => openView({ kind: "target", id: `s:${pkgId}:${s.name}` }) },
                h("td", {}, s.name),
                h("td", {}, s.command),
              ),
            ),
          ),
        ),
        section(t("info.content"), renderJson(info.raw || "")),
      );
    }
  } else {
    const c = config.commands.find((x) => `c:${x.id}` === tid);
    if (c) {
      box.append(
        section(t("info.command"), kv([[t("info.name"), c.name], [t("info.folder"), c.cwd], [t("info.command"), c.command]]), h("div", { class: "row" }, btn("edit", t("btn.edit"), { onclick: () => editCommand(c) }))),
        section(t("info.cmdFile"), h("pre", {}, `@echo off\nchcp 65001 >nul\ncd /d "${c.cwd}"\n${c.command}`)),
      );
    }
  }
  box.scrollTop = scroll;
}

function playStop(tid, disabled) {
  return isRunning(tid)
    ? h("button", { class: "icon stop", title: t("side.stop"), onclick: (e) => (e.stopPropagation(), stopTarget(tid)) }, "■")
    : h("button", { class: "icon play", title: t("side.start"), disabled, onclick: (e) => (e.stopPropagation(), startTarget(tid)) }, "▶");
}

function isSelected(kind, id) {
  return view?.kind === kind && view.id === id ? " selected" : "";
}

// ---------- Sidebar search ----------

let searchQuery = "";
// Lowercase without accents, so "configuracao" finds "Configuração".
const norm = (str) => (str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// Every word of the query must appear in one of the texts.
function matches(...texts) {
  const words = norm(searchQuery).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = texts.map(norm).join("\n");
  return words.every((w) => hay.includes(w));
}
const emptyNote = (key) => h("div", { class: "empty-note" }, t(searchQuery.trim() ? "side.noResults" : key));

function setSearch(value) {
  searchQuery = value;
  $("search").value = value;
  $("search-clear").hidden = !value;
  renderSidebar();
}

$("search").addEventListener("input", (e) => setSearch(e.target.value));
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    setSearch("");
    e.target.blur();
  }
});
$("search-clear").addEventListener("click", () => {
  setSearch("");
  $("search").focus();
});
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
    e.preventDefault();
    if ($("term-wrap").contains(document.activeElement) && findAvailable()) return openFind();
    $("search").focus();
    $("search").select();
  }
});

function renderSidebar() {
  const searching = !!searchQuery.trim();

  // Groups
  const groupsEl = $("groups");
  groupsEl.replaceChildren();
  const groups = config.groups.filter((g) => matches(g.name));
  if (!groups.length) groupsEl.append(emptyNote("side.noGroups"));
  for (const g of groups) {
    const gs = groupState(g);
    groupsEl.append(
      h(
        "div",
        { class: `row-item${isSelected("group", g.id)}`, onclick: () => openView({ kind: "group", id: g.id }) },
        h("span", { class: `dot ${gs.cls}` }),
        h("span", { class: "name" }, g.name),
        h("span", { class: "meta" }, `${gs.running}/${gs.total}`),
        h(
          "span",
          { class: "btns" },
          gs.running
            ? h("button", { class: "icon stop", title: t("side.stopAll"), onclick: (e) => (e.stopPropagation(), stopGroup(g.id)) }, "■")
            : h("button", { class: "icon play", title: t("side.startAll"), onclick: (e) => (e.stopPropagation(), startGroup(g.id)) }, "▶"),
          h("button", { class: "icon", title: t("side.edit"), onclick: (e) => (e.stopPropagation(), editGroup(g)) }, "✎"),
          h("button", { class: "icon", title: t("side.removeGroup"), onclick: (e) => (e.stopPropagation(), removeGroup(g)) }, "✕"),
        ),
      ),
    );
  }

  // Packages
  const pkgsEl = $("packages");
  pkgsEl.replaceChildren();
  let shownPkgs = 0;
  for (const p of config.packages) {
    const info = pkgInfo[p.id];
    // Package name or folder matches: show all its scripts; otherwise only the matching scripts.
    const pkgMatches = matches(p.label, info?.name, p.name, p.path);
    const scripts = pkgMatches ? info?.scripts || [] : (info?.scripts || []).filter((s) => matches(s.name, s.command));
    if (searching && !pkgMatches && !scripts.length) continue;
    shownPkgs++;
    // While searching, packages open so the matching scripts are visible.
    const isCollapsed = !searching && collapsed.has(p.id);
    const runningHere = (info?.scripts || []).filter((s) => isRunning(`s:${p.id}:${s.name}`)).length;
    pkgsEl.append(
      h(
        "div",
        {
          class: "row-item pkg",
          title: p.path,
          onclick: () => {
            if (searching) return;
            isCollapsed ? collapsed.delete(p.id) : collapsed.add(p.id);
            renderSidebar();
          },
        },
        h("span", { class: "caret" }, isCollapsed ? "▸" : "▾"),
        h("span", { class: "name" }, pkgLabel(p)),
        h("span", { class: "meta" }, info?.error ? t("side.error") : runningHere ? t("side.runningCount", { n: runningHere }) : info?.manager || ""),
        h(
          "span",
          { class: "btns" },
          h("button", { class: "icon", title: t("side.edit"), onclick: (e) => (e.stopPropagation(), editPackage(p)) }, "✎"),
          h("button", { class: "icon", title: t("side.reread"), onclick: (e) => (e.stopPropagation(), refreshPackage(p)) }, "↻"),
          h("button", { class: "icon", title: t("side.removePackage"), onclick: (e) => (e.stopPropagation(), removePackage(p)) }, "✕"),
        ),
      ),
    );
    if (isCollapsed) continue;
    if (info?.error) {
      pkgsEl.append(h("div", { class: "empty-note", style: "padding-left:30px;color:var(--red)" }, info.error));
      continue;
    }
    for (const s of scripts) {
      const tid = `s:${p.id}:${s.name}`;
      pkgsEl.append(
        h(
          "div",
          { class: `row-item script${isSelected("target", tid)}`, title: s.command, onclick: () => openView({ kind: "target", id: tid }) },
          dotFor(tid),
          h("span", { class: "name" }, s.name),
          h("span", { class: "btns" }, playStop(tid)),
        ),
      );
    }
  }

  if (!shownPkgs) pkgsEl.append(emptyNote("side.noPackages"));

  // Commands
  const cmdsEl = $("commands");
  cmdsEl.replaceChildren();
  const commands = config.commands.filter((c) => matches(c.name, c.command, c.cwd));
  if (!commands.length) cmdsEl.append(emptyNote("side.noCommands"));
  for (const c of commands) {
    const tid = `c:${c.id}`;
    cmdsEl.append(
      h(
        "div",
        { class: `row-item${isSelected("target", tid)}`, title: `${c.command}\n${c.cwd}`, onclick: () => openView({ kind: "target", id: tid }) },
        dotFor(tid),
        h("span", { class: "name" }, c.name),
        h(
          "span",
          { class: "btns" },
          playStop(tid),
          h("button", { class: "icon", title: t("side.edit"), onclick: (e) => (e.stopPropagation(), editCommand(c)) }, "✎"),
          h("button", { class: "icon", title: t("side.removeCommand"), onclick: (e) => (e.stopPropagation(), removeCommand(c)) }, "✕"),
        ),
      ),
    );
  }
}

function render() {
  renderSidebar();
  renderHeader();
}

// ---------- Config ----------

/** Version of the config.json shape this app writes. */
const CONFIG_VERSION = 1;

/**
 * Steps that turn a config of version N into N + 1, keyed by N. A new version adds one step here
 * (rename, move, drop or fill fields) and bumps CONFIG_VERSION; steps are never edited afterwards.
 */
const CONFIG_MIGRATIONS = {
  // 0 → 1: files from before versioning. Same shape, only the "version" field is new.
  0: (c) => c,
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const configVersion = (raw) => (Number.isInteger(raw?.version) && raw.version >= 0 ? raw.version : 0);

/** Looks like a config of this app (a saved config.json or a backup of one). */
const looksLikeConfig = (raw) =>
  isObject(raw) && ["packages", "commands", "groups"].some((k) => Array.isArray(raw[k]));

/**
 * Brings a config read from disk up to CONFIG_VERSION. Returns { config, from }.
 * A config from a newer app is kept as is (its unknown fields are not touched).
 */
function migrateConfig(raw) {
  let c = isObject(raw) ? structuredClone(raw) : {};
  const from = configVersion(c);
  for (let v = from; v < CONFIG_VERSION; v++) {
    c = CONFIG_MIGRATIONS[v](c);
    c.version = v + 1;
  }
  const list = (x) => (Array.isArray(x) ? x : []);
  const { version, packages, commands, groups, settings, ...rest } = c;
  return {
    from,
    config: {
      version: Math.max(from, CONFIG_VERSION),
      packages: list(packages),
      commands: list(commands),
      groups: list(groups).map((g) => ({ ...g, members: list(g.members) })),
      settings: isObject(settings) ? settings : {},
      ...rest,
    },
  };
}

async function saveConfig() {
  try {
    await invoke("save_config", { config });
  } catch (err) {
    console.error("save_config", err);
  }
}

async function refreshPackage(p) {
  try {
    pkgInfo[p.id] = await invoke("read_package", { path: p.path });
    pkgInfo[p.id].readAt = now();
    if (pkgInfo[p.id].name && p.name !== pkgInfo[p.id].name) {
      p.name = pkgInfo[p.id].name;
      saveConfig();
    }
  } catch (err) {
    pkgInfo[p.id] = { error: String(err), readAt: now() };
  }
  render();
}

async function addPackage() {
  const picked = await openDialog({
    title: t("dlg.pickPackages"),
    multiple: true,
    filters: [{ name: "package.json", extensions: ["json"] }],
  });
  if (!picked) return;
  const added = [];
  for (const path of [].concat(picked)) {
    if (config.packages.some((p) => p.path.toLowerCase() === path.toLowerCase())) continue;
    const p = { id: uid(), path, name: "" };
    config.packages.push(p);
    added.push(p);
    await refreshPackage(p);
  }
  saveConfig();
  render();
  // One package: its dialog opens right away (name, save to disk). Several: edit them later.
  if (added.length === 1) editPackage(added[0], true);
}

const pkgLabel = (p) => p.label || pkgInfo[p.id]?.name || p.name || p.path;

// Package dialog
const pkgDialog = $("package-dialog");
let editingPackage = null;

function editPackage(p, isNew = false) {
  editingPackage = p;
  const f = pkgDialog.querySelector("form");
  $("package-dialog-title").textContent = isNew ? t("dlg.newPackage") : t("dlg.editPackage");
  const label = field(f, "label");
  label.value = p.label || "";
  label.placeholder = pkgInfo[p.id]?.name || p.name || "";
  field(f, "path").value = p.path;
  field(f, "saveLog").checked = !!p.saveLog;
  pkgDialog.returnValue = "";
  pkgDialog.showModal();
}

pkgDialog.addEventListener("close", () => {
  if (pkgDialog.returnValue !== "ok" || !editingPackage) return;
  const f = pkgDialog.querySelector("form");
  const label = field(f, "label").value.trim();
  if (label) editingPackage.label = label;
  else delete editingPackage.label;
  editingPackage.saveLog = field(f, "saveLog").checked;
  saveConfig();
  render();
});

function runningIn(prefix) {
  return Object.keys(status).filter((tid) => tid.startsWith(prefix) && isRunning(tid));
}

async function removePackage(p) {
  const name = pkgLabel(p);
  if (!(await ask(t("ask.removePackage", { name }), { title: t("ask.removePackageTitle"), kind: "warning" }))) return;
  for (const tid of runningIn(`s:${p.id}:`)) await stopTarget(tid);
  config.packages = config.packages.filter((x) => x !== p);
  const prefix = `s:${p.id}:`;
  for (const g of config.groups) g.members = g.members.filter((m) => !m.startsWith(prefix));
  if (view?.id?.startsWith?.(prefix)) view = null;
  saveConfig();
  render();
}

// Command dialog
const cmdDialog = $("command-dialog");
let editingCommand = null;

function editCommand(c = null) {
  editingCommand = c;
  const f = cmdDialog.querySelector("form");
  $("command-dialog-title").textContent = c ? t("dlg.editCommand") : t("dlg.newCommand");
  field(f, "name").value = c?.name || "";
  field(f, "cwd").value = c?.cwd || "";
  field(f, "command").value = c?.command || "";
  field(f, "saveLog").checked = !!c?.saveLog;
  cmdDialog.returnValue = "";
  cmdDialog.showModal();
}

$("pick-cwd").addEventListener("click", async () => {
  const dir = await openDialog({ directory: true, title: t("dlg.pickFolder") });
  if (dir) field(cmdDialog.querySelector("form"), "cwd").value = dir;
});

cmdDialog.addEventListener("close", () => {
  if (cmdDialog.returnValue !== "ok") return;
  const f = cmdDialog.querySelector("form");
  const data = {
    name: field(f, "name").value.trim(),
    cwd: field(f, "cwd").value.trim(),
    command: field(f, "command").value.trim(),
    saveLog: field(f, "saveLog").checked,
  };
  if (!data.name || !data.cwd || !data.command) return;
  if (editingCommand) Object.assign(editingCommand, data);
  else config.commands.push({ id: uid(), ...data });
  saveConfig();
  render();
});

async function removeCommand(c) {
  if (!(await ask(t("ask.removeCommand", { name: c.name }), { title: t("ask.removeCommandTitle"), kind: "warning" }))) return;
  const tid = `c:${c.id}`;
  await stopTarget(tid);
  config.commands = config.commands.filter((x) => x !== c);
  for (const g of config.groups) g.members = g.members.filter((m) => m !== tid);
  if (view?.id === tid) view = null;
  saveConfig();
  render();
}

// Group dialog
const groupDialog = $("group-dialog");
let editingGroup = null;

function editGroup(g = null) {
  editingGroup = g;
  const f = groupDialog.querySelector("form");
  $("group-dialog-title").textContent = g ? t("dlg.editGroup") : t("dlg.newGroup");
  field(f, "name").value = g?.name || "";
  const list = $("group-targets");
  list.replaceChildren();
  const chosen = new Set(g?.members || []);
  const option = (tid, label, cmd) =>
    h("label", {}, h("input", { type: "checkbox", value: tid, checked: chosen.has(tid) }), label, h("span", { class: "cmd" }, cmd));

  for (const p of config.packages) {
    const info = pkgInfo[p.id];
    if (!info?.scripts?.length) continue;
    list.append(h("div", { class: "gt-head" }, pkgLabel(p)));
    for (const s of info.scripts) list.append(option(`s:${p.id}:${s.name}`, s.name, s.command));
  }
  if (config.commands.length) {
    list.append(h("div", { class: "gt-head" }, t("dlg.commandsHead")));
    for (const c of config.commands) list.append(option(`c:${c.id}`, c.name, c.command));
  }
  if (!list.children.length) list.append(h("div", { class: "empty-note" }, t("dlg.addFirst")));
  groupDialog.returnValue = "";
  groupDialog.showModal();
}

groupDialog.addEventListener("close", () => {
  if (groupDialog.returnValue !== "ok") return;
  const f = groupDialog.querySelector("form");
  const name = field(f, "name").value.trim();
  if (!name) return;
  // Keep the order members already had, append new ones in list order.
  const picked = [...$("group-targets").querySelectorAll("input:checked")].map((i) => i.value);
  const prev = editingGroup?.members.filter((m) => picked.includes(m)) || [];
  const members = [...prev, ...picked.filter((m) => !prev.includes(m))];
  if (editingGroup) Object.assign(editingGroup, { name, members });
  else config.groups.push({ id: uid(), name, members });
  saveConfig();
  if (view?.kind === "group" && editingGroup && view.id === editingGroup.id) openView(view);
  else render();
});

async function removeGroup(g) {
  if (!(await ask(t("ask.removeGroup", { name: g.name }), { title: t("ask.removeGroupTitle"), kind: "warning" }))) return;
  config.groups = config.groups.filter((x) => x !== g);
  if (view?.kind === "group" && view.id === g.id) view = null;
  saveConfig();
  render();
}

$("add-package").addEventListener("click", addPackage);
$("add-command").addEventListener("click", () => editCommand());
$("add-group").addEventListener("click", () => editGroup());

// Refresh script lists when coming back to the window (package.json may have changed).
window.addEventListener("focus", () => {
  for (const p of config.packages) refreshPackage(p);
});

// ---------- Settings: language, theme, footer ----------

const DONATE_URL = "https://ko-fi.com/brunosajermann";
const REPO_URL = "https://github.com/sajermann/dev-script-runner";
const THEMES = ["system", "light", "dark"];
const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24"><rect width="20" height="14" x="2" y="3" rx="2" /><path d="M8 21h8" /><path d="M12 17v4" /></svg>',
  light: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" /></svg>',
  dark: '<svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>',
};
// Terminal colors per theme. On white, the default ANSI palette is hard to read,
// so the light one uses GitHub's light terminal colors.
const TERM_THEMES = {
  dark: { background: "#0d1117", foreground: "#d6dde6", cursor: "#0d1117", selectionBackground: "#264f78" },
  light: {
    background: "#ffffff",
    foreground: "#1f2328",
    cursor: "#ffffff",
    selectionBackground: "#add6ff",
    black: "#24292f",
    red: "#cf222e",
    green: "#116329",
    yellow: "#4d2d00",
    blue: "#0969da",
    magenta: "#8250df",
    cyan: "#1b7c83",
    white: "#6e7781",
    brightBlack: "#57606a",
    brightRed: "#a40e26",
    brightGreen: "#1a7f37",
    brightYellow: "#633c01",
    brightBlue: "#218bff",
    brightMagenta: "#a475f9",
    brightCyan: "#3192aa",
    brightWhite: "#8c959f",
  },
};
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
let appVersion = "";

const settings = () => (config.settings ||= {});

function applyTheme() {
  const mode = THEMES.includes(settings().theme) ? settings().theme : "system";
  const effective = mode === "system" ? (systemDark.matches ? "dark" : "light") : mode;
  document.documentElement.dataset.theme = effective;
  term.options.theme = TERM_THEMES[effective];
  const btn = $("theme-btn");
  btn.innerHTML = THEME_ICONS[mode];
  btn.title = t(`theme.${mode}`);
}
systemDark.addEventListener("change", applyTheme);

// "system" (the default) follows the system's language, like the theme does.
const LANG_MODES = ["system", ...LANGS];
const langMode = () => (LANGS.includes(settings().lang) ? settings().lang : "system");

function applyLanguage() {
  const mode = langMode();
  setLang(mode === "system" ? systemLang() : mode);
  applyStatic();
  $("lang-btn").title =
    mode === "system" ? t("lang.system", { name: langName(getLang()) }) : t("lang.fixed", { name: langName(mode) });
  $("app-version").textContent = appVersion ? t("footer.version", { v: appVersion }) : "";
  applyTheme(); // its tooltip is translated too
  render();
}

$("lang-btn").addEventListener("click", () => {
  const next = LANG_MODES[(LANG_MODES.indexOf(langMode()) + 1) % LANG_MODES.length];
  if (next === "system") delete settings().lang;
  else settings().lang = next;
  applyLanguage();
  saveConfig();
});

$("theme-btn").addEventListener("click", () => {
  const current = THEMES.includes(settings().theme) ? settings().theme : "system";
  settings().theme = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
  applyTheme();
  saveConfig();
});

// Sidebar width: dragged on its right edge, saved when the drag ends.
const SIDEBAR_DEFAULT = 300;
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX_SHARE = 0.6; // of the window width

function clampSidebar(w) {
  return Math.round(Math.max(SIDEBAR_MIN, Math.min(w, window.innerWidth * SIDEBAR_MAX_SHARE)));
}

function applySidebarWidth() {
  const w = clampSidebar(settings().sidebarWidth || SIDEBAR_DEFAULT);
  document.documentElement.style.setProperty("--sidebar-w", `${w}px`);
}
window.addEventListener("resize", applySidebarWidth);

$("sidebar-resizer").addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const handle = e.currentTarget;
  handle.setPointerCapture(e.pointerId);
  document.body.classList.add("resizing");
  const move = (ev) => {
    settings().sidebarWidth = clampSidebar(ev.clientX);
    applySidebarWidth();
  };
  const up = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
    document.body.classList.remove("resizing");
    saveConfig();
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
});

$("sidebar-resizer").addEventListener("dblclick", () => {
  delete settings().sidebarWidth;
  applySidebarWidth();
  saveConfig();
});

// The browser is opened by the app itself, outside any process tree it manages.
$("github-btn").addEventListener("click", () => {
  openUrl(REPO_URL).catch((err) => console.error("openUrl", err));
});
$("donate").addEventListener("click", () => {
  openUrl(DONATE_URL).catch((err) => console.error("openUrl", err));
});

// ---------- Logs on disk ----------

let defaultLogDir = "";
const RETENTION_DEFAULT = 30;
const logDir = () => settings().logDir || defaultLogDir;
const retentionDays = () => (Number.isInteger(settings().logRetentionDays) ? settings().logRetentionDays : RETENTION_DEFAULT);

/** What the backend needs to write one play's log; the texts go translated. */
function logSpec(target, at) {
  return {
    dir: logDir(),
    name: target.logName,
    header: [
      target.label,
      `${t("log.started")}: ${at.toLocaleString(locale())}`,
      `${t("log.folder")}: ${target.cwd}`,
      `${t("log.command")}: ${target.command}`,
    ].join("\n"),
    texts: { stopped: t("log.stopped"), exited: t("log.exited"), crashed: t("log.crashed"), code: t("log.code") },
  };
}

async function openPath(path, dir = false) {
  try {
    await invoke("open_path", { path, dir });
  } catch (err) {
    await ask(t("ask.openLogFailed", { err }), { kind: "error" });
  }
}

const logButton = (tid) =>
  btn("file", t("btn.openLog"), { onclick: () => openPath(status[tid].logPath), title: t("btn.openLogTitle") });

function cleanupLogs() {
  const days = retentionDays();
  if (days > 0 && logDir()) invoke("cleanup_logs", { dir: logDir(), days }).catch((err) => console.error("cleanup_logs", err));
}

// ---------- Settings dialog ----------

const setDialog = $("settings-dialog");
const setForm = setDialog.querySelector("form");

function renderEstimate() {
  const n = Number(field(setForm, "historyLines").value) || HISTORY_DEFAULT;
  const mb = (bytes) => Math.max(1, Math.round(bytes / 1e6));
  // Text is kept as UTF-16 (2 bytes a character); xterm keeps 12 bytes per cell.
  $("history-estimate").textContent = t("set.estimate", {
    mb: mb(n * CHARS_PER_LINE * 2),
    term: mb(n * term.cols * 12),
  });
}

function openSettings() {
  const select = field(setForm, "historyLines");
  select.replaceChildren(
    ...HISTORY_CHOICES.map((n) => h("option", { value: n, selected: n === historyLines() }, n.toLocaleString(locale()))),
  );
  renderEstimate();
  field(setForm, "logDir").value = logDir();
  field(setForm, "logRetentionDays").value = retentionDays();
  setDialog.returnValue = "";
  setDialog.showModal();
}

field(setForm, "historyLines").addEventListener("change", renderEstimate);
$("settings-btn").addEventListener("click", openSettings);
$("pick-log-dir").addEventListener("click", async () => {
  const dir = await openDialog({ directory: true, title: t("set.logDir"), defaultPath: field(setForm, "logDir").value || undefined });
  if (dir) field(setForm, "logDir").value = dir;
});
$("open-log-dir").addEventListener("click", () => openPath(field(setForm, "logDir").value.trim() || defaultLogDir, true));
$("default-log-dir").addEventListener("click", () => (field(setForm, "logDir").value = defaultLogDir));

setDialog.addEventListener("close", () => {
  if (setDialog.returnValue !== "ok") return;
  settings().historyLines = Number(field(setForm, "historyLines").value) || HISTORY_DEFAULT;
  const dir = field(setForm, "logDir").value.trim();
  if (!dir || dir === defaultLogDir) delete settings().logDir;
  else settings().logDir = dir;
  const days = parseInt(field(setForm, "logRetentionDays").value, 10);
  settings().logRetentionDays = Number.isFinite(days) && days >= 0 ? days : RETENTION_DEFAULT;
  term.options.scrollback = historyLines();
  saveConfig();
  cleanupLogs();
});

// Backup: the whole config (packages, commands, groups, settings) to a file, and back.

const JSON_FILTER = [{ name: "JSON", extensions: ["json"] }];

async function exportConfig() {
  const date = new Date().toISOString().slice(0, 10);
  const path = await saveDialog({
    title: t("set.export"),
    defaultPath: `dev-script-runner-config-${date}.json`,
    filters: JSON_FILTER,
  });
  if (!path) return;
  try {
    await invoke("export_config", { path, config });
    await message(t("ask.exported", { path }), { title: t("set.backup"), kind: "info" });
  } catch (err) {
    await message(t("ask.exportFailed", { err }), { title: t("set.backup"), kind: "error" });
  }
}

async function importConfig() {
  if (Object.keys(status).some(isRunning)) {
    await message(t("ask.importRunning"), { title: t("set.backup"), kind: "warning" });
    return;
  }
  const path = await openDialog({ title: t("set.import"), filters: JSON_FILTER, multiple: false, directory: false });
  if (!path) return;
  let raw;
  try {
    raw = await invoke("read_config_file", { path });
  } catch (err) {
    await message(t("ask.importFailed", { err }), { title: t("set.backup"), kind: "error" });
    return;
  }
  if (!looksLikeConfig(raw)) {
    await message(t("ask.importInvalid"), { title: t("set.backup"), kind: "error" });
    return;
  }
  if (configVersion(raw) > CONFIG_VERSION) {
    await message(t("ask.importNewer", { v: configVersion(raw) }), { title: t("set.backup"), kind: "error" });
    return;
  }
  const { config: imported } = migrateConfig(raw);
  const counts = { p: imported.packages.length, c: imported.commands.length, g: imported.groups.length };
  if (!(await ask(t("ask.importConfirm", counts), { title: t("set.import"), kind: "warning" }))) return;

  // The current one is copied aside first, in case the import was a mistake.
  await invoke("backup_config", { tag: "before-import", overwrite: true }).catch((err) => console.error("backup_config", err));
  config = imported;
  await saveConfig();
  setDialog.close("cancel"); // its fields show the old settings
  for (const id of Object.keys(pkgInfo)) delete pkgInfo[id];
  view = null;
  term.options.scrollback = historyLines();
  applySidebarWidth();
  applyLanguage();
  cleanupLogs();
  await Promise.all(config.packages.map((p) => refreshPackage(p)));
  render();
  refit();
}

$("export-config").addEventListener("click", exportConfig);
$("import-config").addEventListener("click", importConfig);

// ---------- Boot ----------

async function boot() {
  // Language and theme from the system first, so nothing shows untranslated or flashes.
  applyLanguage();
  const saved = await invoke("load_config").catch(() => ({}));
  const { config: loaded, from } = migrateConfig(saved);
  config = loaded;
  if (from < CONFIG_VERSION) {
    // Converted from an older app: the original is copied aside first, then saved in the new shape.
    await invoke("backup_config", { tag: `v${from}`, overwrite: false }).catch((err) => console.error("backup_config", err));
    await saveConfig();
  }
  appVersion = await getVersion().catch(() => "");
  defaultLogDir = await invoke("default_log_dir").catch(() => "");
  term.options.scrollback = historyLines();
  cleanupLogs();
  applySidebarWidth();
  applyLanguage();
  if (from > CONFIG_VERSION) {
    await message(t("ask.configNewer", { v: from }), { title: t("ask.configNewerTitle"), kind: "warning" });
  }
  await Promise.all(config.packages.map((p) => refreshPackage(p)));
  // After a window reload, processes started before are still running.
  for (const r of await invoke("list_running")) status[r.id] = { state: "running", at: now(), runId: r.runId, logPath: r.logPath };
  render();
  refit();
}

boot();
