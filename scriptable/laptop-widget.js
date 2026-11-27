// laptop-widget.js: today's laptop screen time, as a Scriptable widget (v4).
//
// Reads GET <Worker URL>/laptop with "Authorization: Bearer <token>".
// URL and token live in Scriptable's Keychain. They are asked for on the
// first run in the app, and again whenever the Worker says the token is wrong.
//
// small:       "laptop" + change vs. yesterday, total, top 3 (piled)
// medium:      total and today's hours (with gridlines) on the left;
//              "laptop" + change and the top 3 (piled) on the right
// large:       total, update time, hours with gridlines and a 0/30m/60m
//              scale, top 10 labels in two columns (not piled)
// extra large: the same, roomier (iOS 26 portrait widget)
//
// Piles add related labels together (PILES below): claude.ai + claude-code
// = claude, chatgpt.com + codex = chatgpt, gemini counts as antigravity.
//
// Every box has a fixed size, so nothing shrinks or drifts. Colours differ
// only by transparency, so the widget also reads right in the "clear" and
// "tinted" home-screen modes (iOS keeps transparency there, not colour).
// Greyed out when the data is older than an hour; offline: last value.
// Tap with "When Interacting: Run Script": fetches fresh data and shows it.

const KEY_URL = "laptop-widget.url";
const KEY_TOKEN = "laptop-widget.token";
const STALE_MS = 60 * 60 * 1000;

const PILES = {
  "claude.ai": "claude",
  "claude-code": "claude",
  "chatgpt.com": "chatgpt",
  codex: "chatgpt",
  gemini: "antigravity",
};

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

// Room a text needs, with margin: SF Pro is wider than it looks.
const room = (s, size) => Math.ceil(String(s).length * size * 0.66) + 6;

// ---- sizes ----------------------------------------------------------------

// Widget sizes in points, measured on a 393 pt wide iPhone with iOS 26;
// other phones scale with their width. iOS centers content that is smaller.
const BASE = { small: [164, 164], medium: [350, 162], large: [350, 350], extraLarge: [350, 534] };

function family(f) {
  if (f === "small" || f === "medium" || f === "large") return f;
  return f ? "extraLarge" : "medium"; // iOS 26 portrait "extra large"
}

function sizeOf(f) {
  const k = Math.min(Math.max(Device.screenSize().width / 393, 0.9), 1.12);
  return BASE[f].map((v) => Math.floor(v * k));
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
    grid: ink(0.2 * k),
  };
}

// ---- building blocks (all fixed size) -------------------------------------

function box(parent, w, h) {
  const b = parent.addStack();
  b.size = new Size(w, h);
  b.centerAlignContent();
  return b;
}

function vbox(parent, w, h) {
  const b = parent.addStack();
  b.layoutVertically();
  b.size = new Size(w, h);
  return b;
}

function gap(parent, n) {
  if (n > 0) parent.addSpacer(n);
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

function header(parent, w, h, d, p, size) {
  const change = delta(d) || "";
  split(parent, w, h, room(change, size), (l) => {
    const icon = l.addImage(SFSymbol.named("laptopcomputer").image);
    icon.imageSize = new Size(size + 3, size + 3);
    icon.tintColor = p.sub;
    l.addSpacer(5);
    txt(l, "laptop", size, "regular", p.sub);
  }, (r) => {
    if (change) txt(r, change, size, "regular", p.sub);
  });
}

// Total on the left; optionally the update time on the right.
function totalRow(parent, w, h, d, p, size, time) {
  const t = time ? "● " + time : "";
  split(parent, w, h, t ? room(t, 12) : 0,
    (l) => txt(l, duration(d.active_seconds), size, "semibold", p.fg),
    (r) => { if (t) txt(r, t, 12, "regular", p.sub); });
}

// ---- chart ----------------------------------------------------------------
//
// Stacks can't overlap, so every hour column and every gap between columns
// is built from slices, top to bottom: gridlines at 60 and 30 minutes (only
// where no bar covers them), the bar, the baseline. The gaps before 0, 6, 12
// and 18 o'clock carry a dashed vertical line. A full hour = full height.

function chart(parent, w, G, d, p, o) {
  const scaleW = o.scale ? 30 : 0;
  const pad = o.scale ? 6 : 0; // room to center the scale labels on the lines
  const g = o.gap;
  const barW = Math.max(2, Math.floor((w - scaleW - 24 * g) / 24));
  const u = barW + g;
  const cw = 24 * u;
  const colH = pad + G + 1 + pad;
  const mid = pad + Math.round(G / 2);
  const base = pad + G; // the baseline's y
  const hourly = Array.isArray(d.hourly) && d.hourly.length === 24 ? d.hourly : new Array(24).fill(0);

  const line = (col, wd, color) => {
    const l = box(col, wd, 1);
    l.backgroundColor = color;
  };

  // One column: horizontal gridlines above a bar of height h.
  const column = (row, wd, h) => {
    const col = vbox(row, wd, colH);
    const top = base - h;
    let y = 0;
    for (const ly of [pad, mid]) {
      if (ly + 1 <= top) {
        gap(col, ly - y);
        line(col, wd, p.grid);
        y = ly + 1;
      }
    }
    gap(col, top - y);
    if (h > 0) {
      const bar = box(col, wd, h);
      bar.backgroundColor = p.fg;
      bar.cornerRadius = Math.min(2, wd / 2);
    }
    line(col, wd, p.grid);
    gap(col, colH - base - 1);
  };

  // A gap column; with `dashed`, a 1 pt dashed line on its left edge.
  const gapColumn = (row, dashed) => {
    if (!dashed) return column(row, g, 0);
    const pair = box(row, g, colH);
    const dash = vbox(pair, 1, colH);
    for (let y = 0; y < colH; y += 4) {
      const piece = box(dash, 1, Math.min(2, colH - y));
      piece.backgroundColor = p.grid;
      gap(dash, Math.min(2, colH - y - 2));
    }
    if (g > 1) column(pair, g - 1, 0);
  };

  const row = box(parent, cw + scaleW, colH);
  row.topAlignContent();
  hourly.forEach((sec, i) => {
    gapColumn(row, i % 6 === 0);
    const h = sec >= 30 ? Math.max(3, Math.round((G * Math.min(sec, 3600)) / 3600)) : 0;
    column(row, barW, h);
  });

  if (o.scale) {
    const s = vbox(row, scaleW, colH);
    const label = (t) => {
      const b = box(s, scaleW, 12);
      b.addSpacer(5);
      txt(b, t, 10, "regular", p.sub);
      b.addSpacer();
    };
    label("60m");
    gap(s, mid - pad - 12);
    label("30m");
    gap(s, base - mid - 12);
    label("0");
  }

  // Hour labels under the dashed lines.
  parent.addSpacer(3);
  const axis = box(parent, cw + scaleW, 13);
  ["0", "6", "12", "18"].forEach((t) => {
    const q = box(axis, 6 * u, 13);
    q.addSpacer(2);
    txt(q, t, 10, "regular", p.sub);
    q.addSpacer();
  });
  gap(axis, scaleW);
  return colH + 3 + 13;
}

// ---- label rows -----------------------------------------------------------

// Name and time in the same font size (name brighter), then the bar.
const ROW = {
  small: { text: 15, font: 12, gap: 3, bar: 3 }, // 21 pt
  normal: { text: 16, font: 13, gap: 4, bar: 4 }, // 24 pt
  large: { text: 18, font: 14, gap: 5, bar: 5 }, // 28 pt
};
const rowH = (r) => r.text + r.gap + r.bar;

function labelRow(parent, w, item, base, p, r) {
  const t = duration(item.seconds);
  split(parent, w, r.text, room(t, r.font),
    (l) => txt(l, item.label, r.font, "medium", p.fg),
    (rt) => txt(rt, t, r.font, "regular", p.sub));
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
function labelColumn(parent, w, items, slots, between, base, p, r) {
  const col = vbox(parent, w, slots * rowH(r) + (slots - 1) * between);
  for (let i = 0; i < slots; i++) {
    if (i > 0) col.addSpacer(between);
    const row = vbox(col, w, rowH(r));
    if (items[i]) labelRow(row, w, items[i], base, p, r);
  }
  return col;
}

function twoColumns(parent, w, labels, slots, between, base, p, r) {
  const colGap = 18;
  const cw = Math.floor((w - colGap) / 2);
  const cols = box(parent, w, slots * rowH(r) + (slots - 1) * between);
  cols.topAlignContent();
  labelColumn(cols, cw, labels.slice(0, slots), slots, between, base, p, r);
  cols.addSpacer(colGap);
  labelColumn(cols, cw, labels.slice(slots, 2 * slots), slots, between, base, p, r);
  return slots * rowH(r) + (slots - 1) * between;
}

// ---- widgets --------------------------------------------------------------

function message(value) {
  const w = new ListWidget();
  w.backgroundColor = palette(false).bg;
  const t = w.addText(value);
  t.font = Font.mediumSystemFont(13);
  t.textColor = palette(false).sub;
  t.centerAlignText();
  return w;
}

function build({ data, problem }, rawFamily) {
  if (!data) {
    return message(problem === "wrong token" ? "laptop: wrong token.\ntap to enter it again." : `laptop: ${problem || "no data"}`);
  }
  const f = family(rawFamily);
  const [W, H] = sizeOf(f);
  const updated = new Date(data.updated_at);
  const p = palette(Date.now() - updated.getTime() > STALE_MS);
  const labels = labelsOf(data);
  const base = Math.max(data.active_seconds, 1);
  const time = clock(updated) + (problem ? ` · ${problem}` : "");

  const w = new ListWidget();
  w.backgroundColor = p.bg;
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);

  if (f === "small") {
    const pad = 14;
    const [iw, ih] = [W - 2 * pad, H - 2 * pad];
    w.setPadding(pad, pad, pad, pad);
    const v = vbox(w, iw, ih);
    header(v, iw, 16, data, p, 12);
    v.addSpacer(2);
    totalRow(v, iw, 32, data, p, 28);
    v.addSpacer();
    labelColumn(v, iw, piled(labels).slice(0, 3), 3, 6, base, p, ROW.small);
    return w;
  }

  if (f === "medium") {
    const pad = 16;
    const [iw, ih] = [W - 2 * pad, H - 2 * pad];
    w.setPadding(pad, pad, pad, pad);
    const row = box(w, iw, ih);
    row.topAlignContent();
    const leftW = Math.round(iw * 0.48);
    const gutter = 20;
    const rightW = iw - leftW - gutter;

    const left = vbox(row, leftW, ih);
    totalRow(left, leftW, 34, data, p, 30);
    left.addSpacer();
    chart(left, leftW, ih - 34 - 8 - 1 - 3 - 13, data, p, { gap: 2, scale: false });

    row.addSpacer(gutter);
    const right = vbox(row, rightW, ih);
    header(right, rightW, 18, data, p, 13);
    right.addSpacer();
    labelColumn(right, rightW, piled(labels).slice(0, 3), 3, 10, base, p, ROW.normal);
    return w;
  }

  // large and extra large: same layout, extra large is roomier
  const xl = f === "extraLarge";
  const pad = xl ? 18 : 16;
  const [iw, ih] = [W - 2 * pad, H - 2 * pad];
  w.setPadding(pad, pad, pad, pad);
  const r = xl ? ROW.large : ROW.normal;
  const slots = 5;
  const between = xl ? 12 : 7;
  const head = xl ? 18 : 16;
  const totalH = xl ? 46 : 38;
  const listH = slots * rowH(r) + (slots - 1) * between;
  const air = xl ? 22 : 10;
  const G = ih - head - 2 - totalH - 6 - air - listH - (1 + 3 + 13 + 12);

  const v = vbox(w, iw, ih);
  header(v, iw, head, data, p, xl ? 14 : 13);
  v.addSpacer(2);
  totalRow(v, iw, totalH, data, p, xl ? 40 : 32, time);
  v.addSpacer(6);
  chart(v, iw, G, data, p, { gap: xl ? 3 : 2, scale: true });
  v.addSpacer();
  twoColumns(v, iw, labels, slots, between, base, p, r);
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
