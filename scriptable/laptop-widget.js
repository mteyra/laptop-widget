// laptop-widget.js: today's laptop screen time, as a Scriptable widget (v3).
//
// Reads GET <Worker URL>/laptop with "Authorization: Bearer <token>".
// URL and token live in Scriptable's Keychain. They are asked for on the
// first run in the app, and again whenever the Worker says the token is wrong.
//
// small:  total, change vs. yesterday, top 3 "piles" (claude-code counts as
//         claude.ai, codex as chatgpt.com, gemini as antigravity)
// medium: total, change, today's hours as bars ending at the update time,
//         top 4 labels
// large:  the same, with the top 10 labels in two columns
//
// Every box has a fixed size, so nothing shrinks or drifts. Colours differ
// only by transparency, so the widget also reads right in the "clear" and
// "tinted" home-screen modes (iOS keeps transparency there, not colour).
// Greyed out when the data is older than an hour; offline: last value.
// Tap with "When Interacting: Run Script": fetches fresh data and shows it.

const KEY_URL = "laptop-widget.url";
const KEY_TOKEN = "laptop-widget.token";
const STALE_MS = 60 * 60 * 1000;

// small widget only: these labels are added to another one
const PILES = { "claude-code": "claude.ai", codex: "chatgpt.com", gemini: "antigravity" };

const fm = FileManager.local();
const CACHE = fm.joinPath(fm.cacheDirectory(), "laptop-widget.json");

// ---- settings -------------------------------------------------------------

const configured = () => Keychain.contains(KEY_URL) && Keychain.contains(KEY_TOKEN);

async function askForSettings(reason) {
  const a = new Alert();
  a.title = "Laptop widget";
  a.message = (reason ? reason + "\n" : "") + "Worker URL and token, saved in Scriptable's Keychain.";
  a.addTextField("https://…workers.dev/laptop", Keychain.contains(KEY_URL) ? Keychain.get(KEY_URL) : "");
  a.addSecureTextField("token", "");
  a.addAction("Save");
  a.addCancelAction("Cancel");
  if ((await a.present()) === -1) return false;
  let url = a.textFieldValue(0).trim();
  const token = a.textFieldValue(1).trim();
  if (!url || !token) return false;
  if (!url.startsWith("https://")) url = "https://" + url;
  if (!/\/laptop$/.test(url)) url = url.replace(/\/+$/, "") + "/laptop";
  Keychain.set(KEY_URL, url);
  Keychain.set(KEY_TOKEN, token);
  return true;
}

// ---- data -----------------------------------------------------------------

function cached() {
  try {
    return fm.fileExists(CACHE) ? JSON.parse(fm.readString(CACHE)) : null;
  } catch (e) {
    return null;
  }
}

// { data, problem, status }: fresh or cached data, and why the fetch failed.
async function load() {
  const req = new Request(Keychain.get(KEY_URL));
  req.headers = { Authorization: `Bearer ${Keychain.get(KEY_TOKEN)}` };
  req.timeoutInterval = 10;
  try {
    const body = await req.loadJSON();
    const status = req.response.statusCode;
    if (status === 200) {
      fm.writeString(CACHE, JSON.stringify(body));
      return { data: body, problem: null, status };
    }
    const problem = status === 401 ? "wrong token" : status === 404 ? "no data yet" : `error ${status}`;
    return { data: cached(), problem, status };
  } catch (e) {
    return { data: cached(), problem: "offline", status: 0 };
  }
}

const tidy = (name) => String(name).trim().toLowerCase().replace(/\s+/g, "-");

// Sum by name, biggest first.
function merged(items) {
  const sums = new Map();
  for (const { label, seconds } of items) sums.set(label, (sums.get(label) || 0) + seconds);
  return [...sums].map(([label, seconds]) => ({ label, seconds })).sort((a, b) => b.seconds - a.seconds);
}

function labelsOf(d) {
  const raw = Array.isArray(d.labels) ? d.labels : (d.top_apps || []).map((a) => ({ label: a.app, seconds: a.seconds }));
  return merged(raw.map((l) => ({ label: tidy(l.label), seconds: l.seconds })));
}

const piled = (labels) => merged(labels.map((l) => ({ label: PILES[l.label] || l.label, seconds: l.seconds })));

// ---- formatting -----------------------------------------------------------

function duration(seconds) {
  const m = seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 0;
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

function delta(d) {
  if (d.yesterday_seconds === null || d.yesterday_seconds === undefined) return null;
  const diff = d.active_seconds - d.yesterday_seconds;
  if (Math.abs(diff) < 60) return "±0m";
  return (diff > 0 ? "+" : "−") + duration(Math.abs(diff));
}

// Follows the phone's 12/24-hour setting; "thu 11:40 pm" if not today.
function clock(date) {
  const t = new DateFormatter();
  t.useNoDateStyle();
  t.useShortTimeStyle();
  let s = t.string(date);
  if (new Date().toDateString() !== date.toDateString()) {
    const day = new DateFormatter();
    day.dateFormat = "EEE";
    s = day.string(date) + " " + s;
  }
  return s.toLowerCase();
}

// ---- colours --------------------------------------------------------------

function palette(stale) {
  const k = stale ? 0.45 : 1;
  const ink = (a) => Color.dynamic(new Color("#000000", a), new Color("#ffffff", a));
  return {
    bg: Color.dynamic(new Color("#ffffff"), new Color("#111111")),
    fg: ink(0.92 * k),
    sub: ink(0.55 * k),
    track: ink(0.14 * k),
  };
}

// ---- building blocks (all fixed size) -------------------------------------

function box(parent, w, h) {
  const b = parent.addStack();
  b.size = new Size(w, h);
  b.centerAlignContent();
  return b;
}

function txt(parent, value, size, weight, color) {
  const t = parent.addText(value);
  t.font = weight === "semibold" ? Font.semiboldSystemFont(size) : weight === "medium" ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}

// A row: left content flush left, right content flush right, in fixed boxes.
function split(parent, w, h, rightW, left, right) {
  const row = box(parent, w, h);
  const l = box(row, w - rightW, h);
  left(l);
  l.addSpacer();
  const r = box(row, rightW, h);
  r.addSpacer();
  right(r);
  return row;
}

function header(parent, w, d, p, size) {
  split(parent, w, 16, 64, (l) => {
    const icon = l.addImage(SFSymbol.named("laptopcomputer").image);
    icon.imageSize = new Size(size + 2, size + 2);
    icon.tintColor = p.sub;
    l.addSpacer(5);
    txt(l, "laptop", size, "regular", p.sub);
  }, (r) => {
    const change = delta(d);
    if (change) txt(r, change, size, "regular", p.sub);
  });
}

function total(parent, w, h, d, p, size) {
  const b = box(parent, w, h);
  txt(b, duration(d.active_seconds), size, "semibold", p.fg);
  b.addSpacer();
}

// 24 bars, one per hour of today (a full hour = full height). Hours without
// use are a 1 pt mark, which also draws the baseline. Below: 0, 12 (under
// the 12 o'clock bar) and the update time at the end.
function chart(parent, w, h, d, p, updated, problem, noon = true) {
  const gap = w > 200 ? 3 : 2;
  const barW = Math.floor((w - 23 * gap) / 24);
  const cw = barW * 24 + gap * 23;
  const at12 = 12 * (barW + gap);
  const hourly = Array.isArray(d.hourly) && d.hourly.length === 24 ? d.hourly : null;
  const time = "● " + clock(updated) + (problem ? ` · ${problem}` : "");

  if (hourly) {
    const bars = parent.addStack();
    bars.size = new Size(cw, h);
    bars.bottomAlignContent();
    hourly.forEach((sec, i) => {
      if (i > 0) bars.addSpacer(gap);
      const used = sec >= 30;
      const bar = bars.addStack();
      bar.size = new Size(barW, used ? Math.max(3, Math.round((h * Math.min(sec, 3600)) / 3600)) : 1);
      bar.cornerRadius = used ? Math.min(2, barW / 2) : 0;
      bar.backgroundColor = used ? p.fg : p.track;
    });
    parent.addSpacer(5);
    const axis = box(parent, cw, 13);
    const a = box(axis, at12, 13);
    txt(a, "0", 11, "regular", p.sub);
    a.addSpacer();
    const b = box(axis, cw - at12, 13);
    if (noon) txt(b, "12", 11, "regular", p.sub);
    b.addSpacer();
    txt(b, time, 11, "regular", p.sub);
  } else {
    const b = box(parent, cw, 13);
    txt(b, time, 11, "regular", p.sub);
    b.addSpacer();
  }
}

// Row: name and time in the same font size (name brighter), then the bar.
const ROW = {
  normal: { text: 16, font: 13, timeW: 52, gap: 4, bar: 4 }, // 24 pt
  small: { text: 15, font: 12, timeW: 46, gap: 3, bar: 3 }, // 21 pt
};
const rowH = (r) => r.text + r.gap + r.bar;

function labelRow(parent, w, item, base, p, r) {
  split(parent, w, r.text, r.timeW,
    (l) => txt(l, item.label, r.font, "medium", p.fg),
    (rt) => txt(rt, duration(item.seconds), r.font, "regular", p.sub));
  parent.addSpacer(r.gap);
  const track = box(parent, w, r.bar);
  track.cornerRadius = r.bar / 2;
  track.backgroundColor = p.track;
  const fill = box(track, Math.min(w, Math.max(r.bar, Math.round((w * item.seconds) / base))), r.bar);
  fill.cornerRadius = r.bar / 2;
  fill.backgroundColor = p.fg;
  track.addSpacer();
}

// Always `slots` rows tall, so columns line up even with fewer labels.
function column(parent, w, items, slots, gap, base, p, r = ROW.normal) {
  const col = parent.addStack();
  col.layoutVertically();
  col.size = new Size(w, slots * rowH(r) + (slots - 1) * gap);
  for (let i = 0; i < slots; i++) {
    if (i > 0) col.addSpacer(gap);
    const row = col.addStack();
    row.layoutVertically();
    row.size = new Size(w, rowH(r));
    if (items[i]) labelRow(row, w, items[i], base, p, r);
  }
}

// ---- widgets --------------------------------------------------------------

const SIZES = { small: [158, 158], medium: [338, 158], large: [338, 354] };

function message(value) {
  const w = new ListWidget();
  w.backgroundColor = palette(false).bg;
  const t = w.addText(value);
  t.font = Font.mediumSystemFont(13);
  t.textColor = palette(false).sub;
  t.centerAlignText();
  return w;
}

function build({ data, problem }, family) {
  if (!data) {
    return message(problem === "wrong token" ? "laptop: wrong token.\ntap to enter it again." : `laptop: ${problem || "no data"}`);
  }
  const updated = new Date(data.updated_at);
  const p = palette(Date.now() - updated.getTime() > STALE_MS);
  const labels = labelsOf(data);
  const base = Math.max(data.active_seconds, 1);

  const w = new ListWidget();
  w.backgroundColor = p.bg;
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);

  if (family === "small") {
    const pad = 12;
    const iw = SIZES.small[0] - 2 * pad; // 134
    w.setPadding(pad, pad, pad, pad);
    header(w, iw, data, p, 12);
    w.addSpacer(2);
    total(w, iw, 30, data, p, 26);
    w.addSpacer();
    column(w, iw, piled(labels).slice(0, 3), 3, 6, base, p, ROW.small);
    return w;
  }

  if (family === "large") {
    const iw = SIZES.large[0] - 32; // 306
    w.setPadding(16, 16, 16, 16);
    header(w, iw, data, p, 13);
    w.addSpacer(2);
    total(w, iw, 40, data, p, 34);
    w.addSpacer(10);
    chart(w, iw, 62, data, p, updated, problem);
    w.addSpacer();
    const cols = box(w, iw, 5 * rowH(ROW.normal) + 4 * 10);
    cols.topAlignContent();
    column(cols, 140, labels.slice(0, 5), 5, 10, base, p);
    cols.addSpacer(26);
    column(cols, 140, labels.slice(5, 10), 5, 10, base, p);
    return w;
  }

  // medium: 306 x 126 inside the padding
  w.setPadding(16, 16, 16, 16);
  const row = box(w, 306, 126);
  row.topAlignContent();
  const left = row.addStack();
  left.layoutVertically();
  left.size = new Size(140, 126);
  header(left, 140, data, p, 13);
  left.addSpacer(2);
  total(left, 140, 36, data, p, 30);
  left.addSpacer();
  chart(left, 140, 34, data, p, updated, problem, false);
  row.addSpacer(22);
  column(row, 144, labels.slice(0, 4), 4, 10, base, p);
  return w;
}

// ---- main -----------------------------------------------------------------

if (config.runsInWidget) {
  Script.setWidget(configured() ? build(await load(), config.widgetFamily) : message("laptop: tap to set up the widget."));
} else {
  // Tapped ("Run Script") or run in the app: fetch fresh data and show it.
  const ready = configured() || (await askForSettings());
  let result = ready ? await load() : null;
  if (result && result.status === 401 && (await askForSettings("The Worker said the token is wrong."))) {
    result = await load();
  }
  if (result) await build(result, "medium").presentMedium();
}
Script.complete();
