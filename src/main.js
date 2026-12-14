import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, ask } from "@tauri-apps/plugin-dialog";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { t, getLang, setLang, locale, applyStatic } from "./i18n.js";
// Alias for places where a local variable named `t` (a target) hides the function.
const tr = t;

// ---------- State ----------

/**
 * Saved to config.json. Targets are addressed as "s:<pkgId>:<script>" or "c:<cmdId>".
 * settings: { lang: "pt" | "en", theme: "system" | "light" | "dark" }
 */
let config = { packages: [], commands: [], groups: [], settings: {} };
/** pkgId -> { name, dir, manager, scripts:[{name, command}] } or { error } */
const pkgInfo = {};
/** targetId -> { state: running|stopped|exited|crashed, code, at, runId } */
const status = {};
/** targetId -> raw terminal output (replayed when the view opens) */
const rawBuf = {};
/** Cleaned lines from every process, in arrival order, for group views. */
const lines = [];
const partial = {};
const restartAfterExit = new Set();
const collapsed = new Set();
/** { kind: "target" | "group", id } */
let view = null;
/** "terminal" or "info" (package.json / command details); only targets have the info tab. */
let tab = "terminal";

const RAW_MAX = 2_000_000;
const LINES_MAX = 30_000;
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
// form.name is the form's own name, so fields are looked up explicitly.
const field = (form, name) => form.querySelector(`[name="${name}"]`);

// ---------- Terminal ----------

const term = new Terminal({
  disableStdin: true,
  cursorBlink: false,
  cursorStyle: "bar",
  cursorInactiveStyle: "none",
  convertEol: false,
  scrollback: 20000,
  fontFamily: "'Cascadia Mono', Consolas, 'Courier New', monospace",
  fontSize: 13,
});
const fit = new FitAddon();
term.loadAddon(fit);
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
    invoke("resize_all", { cols: term.cols, rows: term.rows }).catch(() => {});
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
    const pkgName = info?.name || pkg.name || t("view.package");
    const exists = !!info?.scripts?.some((s) => s.name === script);
    return {
      id: tid,
      label: `${pkgName} › ${script}`,
      short: `${pkgName}:${script}`,
      cwd: info?.dir,
      command: info && !info.error ? scriptCommand(info, script) : null,
      exists,
    };
  }
  if (tid.startsWith("c:")) {
    const cmd = config.commands.find((c) => c.id === tid.slice(2));
    if (!cmd) return null;
    return { id: tid, label: cmd.name, short: cmd.name, cwd: cmd.cwd, command: cmd.command, exists: true };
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

function appendRaw(tid, data) {
  let buf = (rawBuf[tid] || "") + data;
  if (buf.length > RAW_MAX) {
    // Cut at a line start so we do not land in the middle of an escape sequence.
    const cut = buf.indexOf("\n", buf.length - RAW_MAX * 0.75);
    buf = buf.slice(cut + 1);
  }
  rawBuf[tid] = buf;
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

function pushLine(tid, line) {
  // In a mixed view blank lines and npm's spinner frames are only noise.
  const visible = line.replace(/\x1b\[[0-9;]*m/g, "").trim();
  if (visible === "" || /^[|/\\-]$/.test(visible)) return;
  const entry = { t: tid, s: line };
  lines.push(entry);
  if (lines.length > LINES_MAX) lines.splice(0, lines.length - LINES_MAX);
  if (view?.kind === "group") {
    const g = config.groups.find((x) => x.id === view.id);
    if (g?.members.includes(tid)) term.write(groupLine(g, entry));
  }
}

function feedLines(tid, data) {
  // The pseudo console sometimes moves the cursor to the next row instead of
  // sending a newline; without this, two lines would be glued together.
  data = data.replace(/\x1b\[\d*(;\d*)?[HfEB]/g, "\n");
  const parts = ((partial[tid] || "") + data).split("\n");
  partial[tid] = parts.pop();
  if (partial[tid].length > 8000) {
    parts.push(partial[tid]);
    partial[tid] = "";
  }
  for (const p of parts) pushLine(tid, cleanLine(p));
}

function flushPartial(tid) {
  if (partial[tid]) {
    pushLine(tid, cleanLine(partial[tid]));
    partial[tid] = "";
  }
}

function groupLine(g, entry) {
  const idx = g.members.indexOf(entry.t);
  const color = COLORS[idx % COLORS.length];
  const name = getTarget(entry.t)?.short || "?";
  return `\x1b[${color}m[${name}]\x1b[0m ${entry.s}\x1b[0m\r\n`;
}

/** A gray marker line, written to both the raw buffer and the group lines. */
function note(tid, text, color = 90) {
  const msg = `\x1b[${color}m── ${text} ──\x1b[0m`;
  flushPartial(tid);
  const raw = `\r\n${msg}\r\n`;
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
  status[tid] = { state: "running", at: now(), runId: null };
  note(tid, `${hhmm(now())}  ${t.command}   (${t.cwd})`, 90);
  render();
  try {
    refit();
    const runId = await invoke("start_process", {
      id: tid,
      cwd: t.cwd,
      command: t.command,
      cols: term.cols,
      rows: term.rows,
    });
    if (status[tid]?.state === "running" && status[tid].runId == null) status[tid].runId = runId;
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
  appendRaw(id, data);
  feedLines(id, data);
  if (view?.kind === "target" && view.id === id) term.write(data);
});

listen("proc-exit", ({ payload }) => {
  const { id, runId, code, stopped } = payload;
  const st = status[id];
  if (st && st.runId != null && st.runId !== runId) return; // exit of an older run
  const at = now();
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
  render();
  if (restartAfterExit.delete(id)) startTarget(id);
});

// ---------- Views ----------

function openView(next) {
  view = next;
  term.reset();
  if (view.kind === "target") {
    term.write(rawBuf[view.id] || "");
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
  if (view.kind === "target") rawBuf[view.id] = "";
  else {
    const g = groupById(view.id);
    for (let i = lines.length - 1; i >= 0; i--) if (g?.members.includes(lines[i].t)) lines.splice(i, 1);
  }
  term.reset();
}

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
    h("button", { onclick: clearOutput, title: t("btn.clearTitle") }, t("btn.clear")),
    h("button", { onclick: copyAll, title: t("btn.copyAllTitle") }, t("btn.copyAll")),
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
        ? h("button", { class: "danger", onclick: () => stopTarget(view.id) }, t("btn.stop"))
        : h("button", { class: "primary", onclick: () => startTarget(view.id), disabled: !target.exists }, t("btn.start")),
      h("button", { onclick: () => restartTarget(view.id), disabled: !target.exists }, t("btn.restart")),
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
  actions.append(
    gs.running
      ? h("button", { class: "danger", onclick: () => stopGroup(g.id) }, t("btn.stopAll"))
      : null,
    gs.running < gs.total
      ? h("button", { class: "primary", onclick: () => startGroup(g.id) }, gs.running ? t("btn.startStopped") : t("btn.startAll"))
      : null,
    h("button", { onclick: () => restartGroup(g.id) }, t("btn.restart")),
    ...tools,
  );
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
        section(t("info.command"), kv([[t("info.name"), c.name], [t("info.folder"), c.cwd], [t("info.command"), c.command]]), h("div", { class: "row" }, h("button", { onclick: () => editCommand(c) }, t("btn.edit")))),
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

function renderSidebar() {
  // Groups
  const groupsEl = $("groups");
  groupsEl.replaceChildren();
  if (!config.groups.length) groupsEl.append(h("div", { class: "empty-note" }, t("side.noGroups")));
  for (const g of config.groups) {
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
  if (!config.packages.length) pkgsEl.append(h("div", { class: "empty-note" }, t("side.noPackages")));
  for (const p of config.packages) {
    const info = pkgInfo[p.id];
    const isCollapsed = collapsed.has(p.id);
    const runningHere = (info?.scripts || []).filter((s) => isRunning(`s:${p.id}:${s.name}`)).length;
    pkgsEl.append(
      h(
        "div",
        {
          class: "row-item pkg",
          title: p.path,
          onclick: () => {
            isCollapsed ? collapsed.delete(p.id) : collapsed.add(p.id);
            renderSidebar();
          },
        },
        h("span", { class: "caret" }, isCollapsed ? "▸" : "▾"),
        h("span", { class: "name" }, info?.name || p.name || p.path),
        h("span", { class: "meta" }, info?.error ? t("side.error") : runningHere ? t("side.runningCount", { n: runningHere }) : info?.manager || ""),
        h(
          "span",
          { class: "btns" },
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
    for (const s of info?.scripts || []) {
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

  // Commands
  const cmdsEl = $("commands");
  cmdsEl.replaceChildren();
  if (!config.commands.length) cmdsEl.append(h("div", { class: "empty-note" }, t("side.noCommands")));
  for (const c of config.commands) {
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
  for (const path of [].concat(picked)) {
    if (config.packages.some((p) => p.path.toLowerCase() === path.toLowerCase())) continue;
    const p = { id: uid(), path, name: "" };
    config.packages.push(p);
    await refreshPackage(p);
  }
  saveConfig();
  render();
}

function runningIn(prefix) {
  return Object.keys(status).filter((tid) => tid.startsWith(prefix) && isRunning(tid));
}

async function removePackage(p) {
  const name = pkgInfo[p.id]?.name || p.path;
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
  const data = { name: field(f, "name").value.trim(), cwd: field(f, "cwd").value.trim(), command: field(f, "command").value.trim() };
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
    list.append(h("div", { class: "gt-head" }, info.name));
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

function applyLanguage() {
  if (settings().lang) setLang(settings().lang);
  else setLang(getLang());
  applyStatic();
  $("lang-btn").title = `${t("lang.name")} · ${t("lang.switchTo")}`;
  $("app-version").textContent = appVersion ? t("footer.version", { v: appVersion }) : "";
  applyTheme(); // its tooltip is translated too
  render();
}

$("lang-btn").addEventListener("click", () => {
  settings().lang = getLang() === "pt" ? "en" : "pt";
  applyLanguage();
  saveConfig();
});

$("theme-btn").addEventListener("click", () => {
  const current = THEMES.includes(settings().theme) ? settings().theme : "system";
  settings().theme = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
  applyTheme();
  saveConfig();
});

// The browser is opened by the app itself, outside any process tree it manages.
$("donate").addEventListener("click", () => {
  openUrl(DONATE_URL).catch((err) => console.error("openUrl", err));
});

// ---------- Boot ----------

async function boot() {
  // Language and theme from the system first, so nothing shows untranslated or flashes.
  applyLanguage();
  const saved = await invoke("load_config").catch(() => ({}));
  config = {
    packages: saved.packages || [],
    commands: saved.commands || [],
    groups: saved.groups || [],
    settings: saved.settings || {},
  };
  appVersion = await getVersion().catch(() => "");
  applyLanguage();
  await Promise.all(config.packages.map((p) => refreshPackage(p)));
  // After a window reload, processes started before are still running.
  for (const r of await invoke("list_running")) status[r.id] = { state: "running", at: now(), runId: r.runId };
  render();
  refit();
}

boot();
