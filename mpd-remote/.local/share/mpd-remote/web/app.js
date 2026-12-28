"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const fmt = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const m = Math.floor(s / 60);
  return m + ":" + String(s % 60).padStart(2, "0");
};

/* ---------------- API ---------------- */
async function api(path) {
  const r = await fetch(path, { headers: { "Accept": "application/json" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
async function action(type, params = {}) {
  const st = await fetch("/api/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, params }),
  }).then((r) => r.json());
  if (st.error) throw new Error(st.error);
  applyState(st);
  scheduleNextPoll(600);
  return st;
}

/* ---------------- state ---------------- */
let Cur = { state: "stop", song: null, duration: 0, volume: 80 };
let baseElapsed = 0, baseTime = 0, scrubbing = false;
let lib = { albums: [], ready: false };
let albumCache = {};
let currentAlbumId = null;
const coverURL = (id, size = 320) => `/cover?id=${encodeURIComponent(id)}&size=${size}`;

const elapsedNow = () =>
  Cur.state === "play" ? baseElapsed + (performance.now() - baseTime) / 1000 : baseElapsed;

/* ---------------- polling ---------------- */
let pollTimer = null;
function scheduleNextPoll(ms) {
  clearTimeout(pollTimer);
  if (document.hidden) ms = Math.max(ms, 30000);
  pollTimer = setTimeout(poll, ms);
}
async function poll() {
  try {
    const st = await api("/api/state");
    applyState(st);
    setConn(true);
    const s = st.state;
    scheduleNextPoll(s === "play" ? 4000 : s === "pause" ? 12000 : 15000);
  } catch (e) {
    setConn(false);
    scheduleNextPoll(5000);
  }
}
function setConn(on) {
  const d = $("#conn");
  d.classList.toggle("on", on);
  d.classList.toggle("off", !on);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });

/* ---------------- apply state ---------------- */
function applyState(st) {
  const prevSong = Cur.song && Cur.song.file;
  Cur = st;
  baseElapsed = st.elapsed || 0;
  baseTime = performance.now();
  renderNowPlaying();
  renderMini();
  renderProgress();
  syncControls();
  highlightTracks();
  if ($("#queueview").classList.contains("hidden") === false) renderQueue();
  if (st.song && st.song.file !== prevSong) setAccent(st.song.album_id, 320);
}

/* ---------------- folders (mirrors the real directory structure) ---------------- */
let stack = [{ name: "Music", path: "" }];
let current = { path: "", dirs: [], files: [] };

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

async function loadFolder(path) {
  try {
    const data = await api("/api/browse?path=" + encodeURIComponent(path));
    current = data;
    renderFolder();
  } catch (e) {
    setConn(false);
    $("#empty").textContent = "Can't reach the MPD server…";
    $("#empty").classList.remove("hidden");
  }
}

function renderFolder() {
  const q = ($("#search").value || "").trim().toLowerCase();
  const dirs = current.dirs.filter((d) => !q || d.name.toLowerCase().includes(q));
  const files = current.files.filter((f) =>
    !q || f.title.toLowerCase().includes(q) || (f.artist || "").toLowerCase().includes(q));

  $("#skeleton").classList.add("hidden");
  const crumb = stack[stack.length - 1];
  $("#crumb").textContent = crumb.name;
  $("#back").classList.toggle("hidden", stack.length <= 1);

  const grid = $("#grid");
  const gf = document.createDocumentFragment();
  for (const d of dirs) {
    const card = document.createElement("button");
    card.className = "card";
    card.innerHTML = `<div class="art">${d.cover ? `<img loading="lazy" decoding="async" src="${coverURL(d.cover, 300)}" onerror="this.style.opacity=0">` : ""}</div>
      <div class="t">${esc(d.name)}</div><div class="a">${d.count} track${d.count === 1 ? "" : "s"}</div>`;
    card.addEventListener("click", () => {
      stack.push({ name: d.name, path: d.path });
      $("#search").value = "";
      loadFolder(d.path);
    });
    gf.appendChild(card);
  }
  grid.replaceChildren(gf);

  const results = $("#results");
  results.classList.toggle("hidden", files.length === 0);
  if (files.length) {
    const rf = document.createDocumentFragment();
    files.forEach((f) => {
      const li = document.createElement("li");
      li.className = "track";
      li.dataset.file = f.file;
      li.innerHTML = `<span class="num">${current.files.indexOf(f) + 1}</span>
        <span class="ti"><span class="tt">${esc(f.title)}</span><span class="ta">${esc(f.artist || "")}</span></span>
        <span class="dur">${f.time ? fmt(f.time) : ""}</span>`;
      li.addEventListener("click", () => playFrom(current.files.indexOf(f)));
      rf.appendChild(li);
    });
    results.replaceChildren(rf);
    highlightTracks();
  } else {
    results.replaceChildren();
  }

  const nothing = dirs.length === 0 && files.length === 0;
  $("#empty").classList.toggle("hidden", !nothing);
  if (nothing) $("#empty").textContent = q ? "No matches" : "This folder is empty.";
}

function highlightTracks() {
  const f = Cur.song && Cur.song.file;
  $$("#results .track").forEach((li) => li.classList.toggle("playing", li.dataset.file === f));
}

function goBack() {
  if (stack.length > 1) {
    stack.pop();
    loadFolder(stack[stack.length - 1].path);
  }
}

function playFrom(index) {
  action("play_paths", { files: current.files.map((f) => f.file), start: index });
}

function playFolder() {
  action("play_dir", { path: stack[stack.length - 1].path });
}

/* ---------------- now playing ---------------- */
function renderNowPlaying() {
  const s = Cur.song;
  const cover = $("#np-cover"), ph = $(".np-art-ph");
  if (s) {
    const url = s.album_id ? coverURL(s.album_id, 600) : "";
    if (url && cover.dataset.url !== url) { cover.dataset.url = url; cover.src = url; }
    cover.classList.toggle("hidden", !url);
    ph.classList.toggle("hidden", !!url);
    $("#np-title").textContent = s.title || "Unknown";
    $("#np-artist").textContent = s.artist || "";
  } else {
    cover.classList.add("hidden"); ph.classList.remove("hidden");
    $("#np-title").textContent = "Nothing playing";
    $("#np-artist").textContent = "Pick an album to start";
  }
  syncControls();
}

function syncControls() {
  const playing = Cur.state === "play";
  const glyph = playing ? "❚❚" : "▶";
  $("#np-play").innerHTML = glyph;
  $("#mini-play").innerHTML = glyph;
  $("#np-repeat").classList.toggle("active", !!Cur.repeat);
  $("#np-random").classList.toggle("active", !!Cur.random);
  const vol = Cur.volume >= 0 ? Cur.volume : 0;
  if (document.activeElement !== $("#np-vol")) setRange($("#np-vol"), vol, 100);
  setRange($("#np-seek"), Cur.duration ? (elapsedNow() / Cur.duration) * 1000 : 0, 1000);
  $("#np-total").textContent = Cur.duration ? fmt(Cur.duration) : "0:00";
}

function renderProgress() {
  if (!scrubbing) {
    const e = elapsedNow();
    $("#np-elapsed").textContent = fmt(e);
    if (Cur.duration) setRange($("#np-seek"), (e / Cur.duration) * 1000, 1000);
  }
  const mf = $("#mini-fill");
  mf.style.width = Cur.duration ? Math.min(100, (elapsedNow() / Cur.duration) * 100) + "%" : "0%";
}
setInterval(renderProgress, 500);

function renderMini() {
  const s = Cur.song;
  const show = !!s;
  $("#mini").classList.toggle("hidden", !show);
  if (!show) return;
  $("#mini-title").textContent = s.title || "";
  $("#mini-artist").textContent = s.artist || "";
  const c = $("#mini-cover");
  const url = s.album_id ? coverURL(s.album_id, 150) : "";
  if (url && c.dataset.url !== url) { c.dataset.url = url; c.src = url; }
}

function setRange(el, value, max) {
  el.value = value;
  const p = max ? (value / max) * 100 : 0;
  el.style.setProperty("--p", p + "%");
}

/* ---------------- accent from cover ---------------- */
const accentCache = {};
function setAccent(albumId, size) {
  if (!albumId) return;
  if (accentCache[albumId]) return applyAccent(accentCache[albumId]);
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 24;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0, 24, 24);
      const d = ctx.getImageData(0, 0, 24, 24).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]);
        if (mx < 30 || mx > 240) continue; // skip near-black/white
        r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
      }
      if (!n) return;
      const col = [r / n, g / n, b / n].map((v) => Math.round(Math.min(255, v * 1.25 + 20)));
      accentCache[albumId] = col;
      applyAccent(col);
    } catch (e) { /* tainted canvas etc */ }
  };
  img.src = coverURL(albumId, size);
}
function applyAccent([r, g, b]) {
  const a = `rgb(${r},${g},${b})`;
  const c = `rgb(${Math.round(255 - (255 - b) * .7)},${Math.round((g + 60) % 255)},${Math.round((r + 80) % 255)})`;
  document.documentElement.style.setProperty("--accent", a);
  document.documentElement.style.setProperty("--accent2", c);
}

/* ---------------- outputs ---------------- */
async function openOutputs() {
  openSheet("outputs");
  const list = $("#outputs-list");
  list.innerHTML = `<li class="opt">Loading…</li>`;
  const outs = await api("/api/outputs");
  const frag = document.createDocumentFragment();
  outs.forEach((o) => {
    const li = document.createElement("li");
    li.className = "opt";
    li.innerHTML = `<span>${esc(o.name)}</span><span class="switch ${o.enabled ? "on" : ""}"></span>`;
    li.addEventListener("click", async () => {
      const sw = li.querySelector(".switch");
      const on = !sw.classList.contains("on");
      sw.classList.toggle("on", on);
      await fetch("/api/output", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: o.id, enabled: on }) });
      toast(on ? "Enabled " + o.name : "Disabled " + o.name);
    });
    frag.appendChild(li);
  });
  list.replaceChildren(frag);
}

/* ---------------- queue ---------------- */
async function renderQueue() {
  const list = $("#queue-list");
  const items = await api("/api/queue");
  const frag = document.createDocumentFragment();
  const playingId = Cur.song && Cur.song.id;
  items.forEach((t, i) => {
    const li = document.createElement("li");
    li.className = "track" + (t.id === playingId ? " playing" : "");
    li.innerHTML = `<span class="num">${i + 1}</span>
      <span class="ti"><span class="tt">${esc(t.title)}</span><span class="ta">${esc(t.artist)}</span></span>
      ${t.id === playingId ? '<span class="bars"><i></i><i></i><i></i></span>' : `<span class="dur">${t.time ? fmt(t.time) : ""}</span>`}`;
    li.addEventListener("click", () => action("playid", { id: t.id }));
    frag.appendChild(li);
  });
  list.replaceChildren(frag);
}

/* ---------------- sheets ---------------- */
function openSheet(id) {
  $("#" + id).classList.remove("hidden");
  $("#" + id).setAttribute("aria-hidden", "false");
  if (id === "queueview") renderQueue();
}
function closeSheet(id) {
  $("#" + id).classList.add("hidden");
  $("#" + id).setAttribute("aria-hidden", "true");
}
$$("[data-close]").forEach((b) => b.addEventListener("click", () => closeSheet(b.dataset.close)));

/* ---------------- toast ---------------- */
let toastT;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.add("hidden"), 1800);
}

/* ---------------- wire controls ---------------- */
$("#np-play").onclick = $("#mini-play").onclick = () => action("toggle");
$("#np-next").onclick = $("#mini-next").onclick = () => action("next");
$("#np-prev").onclick = $("#mini-prev").onclick = () => action("prev");
$("#np-repeat").onclick = () => action("repeat", { value: !Cur.repeat });
$("#np-random").onclick = () => action("random", { value: !Cur.random });
$("#np-out").onclick = openOutputs;
$("#btn-outputs").onclick = openOutputs;
$("#now-queue").onclick = () => openSheet("queueview");
$("#queue-clear").onclick = async () => { await action("clear"); renderQueue(); toast("Queue cleared"); };
$("#mini").onclick = (e) => { if (!e.target.closest(".ctl")) openSheet("now"); };

$("#btn-search").onclick = () => {
  $("#searchbar").classList.toggle("hidden");
  if (!$("#searchbar").classList.contains("hidden")) $("#search").focus();
  else { $("#search").value = ""; renderFolder(); }
};
$("#search-close").onclick = () => { $("#searchbar").classList.add("hidden"); $("#search").value = ""; renderFolder(); };
let searchT;
$("#search").oninput = () => { clearTimeout(searchT); searchT = setTimeout(renderGrid, 120); };

$("#back").onclick = goBack;

/* seek */
const seek = $("#np-seek");
seek.addEventListener("input", () => { scrubbing = true; setRange(seek, +seek.value, 1000);
  if (Cur.duration) $("#np-elapsed").textContent = fmt((+seek.value / 1000) * Cur.duration); });
seek.addEventListener("change", () => {
  scrubbing = false;
  if (Cur.duration) action("seek", { pos: (+seek.value / 1000) * Cur.duration });
});

/* volume (throttled) */
let volT, volPending;
$("#np-vol").addEventListener("input", () => {
  const v = +$("#np-vol").value;
  setRange($("#np-vol"), v, 100);
  volPending = v;
  clearTimeout(volT);
  volT = setTimeout(() => action("volume", { value: volPending }), 120);
});

/* ---------------- install (PWA) ---------------- */
let deferredPrompt;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  if (!localStorage.getItem("noinstall")) $("#install").classList.remove("hidden");
});
$("#install-no").onclick = () => { localStorage.setItem("noinstall", "1"); $("#install").classList.add("hidden"); };
$("#install-yes").onclick = async () => {
  $("#install").classList.add("hidden");
  if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; }
};
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

/* ---------------- boot ---------------- */
loadFolder("");
poll();
