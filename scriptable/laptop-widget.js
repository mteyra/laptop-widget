// laptop-widget.js: today's laptop screen time, as a Scriptable widget (v4).
//
// Reads GET <Worker URL>/laptop with "Authorization: Bearer <token>".
// URL and token live in Scriptable's Keychain. They are asked for on the
// first run in the app, and again whenever the Worker says the token is wrong.
//
// small:       total, a slim hour strip, and the day's split as ticker rows
//              (PRJ = all AIs + github, terminal, vscode; FUN = youtube +
//              hdtoday; OTH = everything else); they always add up to the total
// medium:      total and today's hours (with gridlines) on the left;
//              "laptop" + change and the top 3 (piled) on the right
// large:       total, update time, hours with gridlines and a 0/30m/60m
//              scale, top 10 labels in two columns (not piled)
// extra large: like large, plus "this week" (a bar per day; iOS 26 portrait)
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

// small only: the day's split. Whatever isn't listed is "other", so the three
// rows always add up to the total.
// Each row: [ticker, labels added into it]. Tickers all have 3 letters.
const SPREAD = [
  ["PRJ", ["claude.ai", "claude-code", "codex", "chatgpt.com", "gemini", "antigravity", "github", "kitty-shell", "vscode"]],
  ["FUN", ["youtube", "hdtoday"]],
];
const OTHER = "OTH";

// The third row is health once the council sends it (MP19, D133 in
// agentic-secretary): today's minutes of workouts, walks and time out, from
// the Fitbit and the phone. Health isn't screen time, so the three rows no
// longer add up to the total; each bar still measures against it. Without
// today's health it stays OTH.
const HEALTH = "HLT";

function spread(d, labels) {
  const rows = SPREAD.map(([label, members]) => ({
    label,
    seconds: labels.filter((l) => members.includes(l.label)).reduce((a, l) => a + l.seconds, 0),
  }));
  const h = d.health;
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (h && h.date === day && Number.isFinite(h.minutes)) return [...rows, { label: HEALTH, seconds: Math.round(h.minutes * 60) }];
  const counted = rows.reduce((a, r) => a + r.seconds, 0);
  return [...rows, { label: OTHER, seconds: Math.max(0, d.active_seconds - counted) }];
}

// Tapping the large and extra large widget opens the screen-time history
// (D133): the council's page, behind the console's password.
const HISTORY_URL = "https://secretary.mteyra.workers.dev/console/screen";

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

// Room a text needs next to a flexible spacer. SF Pro widths per character
// (in em, a bit generous), plus 8 pt: Scriptable's flexible spacer never
// gets narrower than that, which is what cut short times like "17m" to "1…".
const EM = { " ": 0.3, ":": 0.32, ".": 0.3, "·": 0.32, "1": 0.6, m: 0.92, w: 0.82, "●": 0.8 };
const room = (s, size) => Math.ceil([...String(s)].reduce((sum, c) => sum + (EM[c] || 0.66), 0) * size) + 12;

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
  t.font = weight === "mono" ? Font.semiboldMonospacedSystemFont(size)
    : weight === "semibold" ? Font.semiboldSystemFont(size)
    : weight === "medium" ? Font.mediumSystemFont(size)
    : Font.systemFont(size);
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
  if (rightW > 0) {
    const r = box(row, rightW, h);
    r.addSpacer();
    right(r);
  }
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
  // With a scale, the chart fills the full width: the 24 hours, then the
  // gridlines carry on (taking the points left over from whole-number bar
  // widths) up to the 60m / 30m / 0 labels, which sit flush right.
  const labelW = o.scale ? room("60m", 10) : 0;
  const pad = o.scale ? 6 : 0; // room to center the scale labels on the lines
  const g = o.gap;
  const barW = Math.max(2, Math.floor((w - (o.scale ? labelW + 6 : 0) - 24 * g) / 24));
  const u = barW + g;
  const cw = 24 * u;
  const tailW = o.scale ? w - cw - labelW : 0;
  const scaleW = tailW + labelW;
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
    column(row, tailW, 0); // the gridlines run on up to the labels
    const s = vbox(row, labelW, colH);
    const label = (t) => {
      const b = box(s, labelW, 12);
      b.addSpacer();
      txt(b, t, 10, "regular", p.sub);
    };
    label("60m");
    gap(s, mid - pad - 12);
    label("30m");
    gap(s, base - mid - 12);
    label("0");
  }

  if (o.axis === false) return colH;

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
  normal: { text: 16, font: 13, gap: 4, bar: 4 }, // 24 pt
  large: { text: 17, font: 13, gap: 5, bar: 5 }, // 27 pt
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

// Ticker rows (small widget): code | bar | time on one line. All bars start
// and end at the same x, so the three read like a stock board.
function tickerRows(parent, w, rows, base, p) {
  const h = 15;
  const codeW = Math.max(...rows.map((r) => room(r.label, 11))); // fits "FUN" too
  const timeW = Math.max(...rows.map((r) => room(duration(r.seconds), 11)));
  const barW = w - codeW - timeW - 2;
  rows.forEach((r, i) => {
    if (i > 0) parent.addSpacer(7);
    const row = box(parent, w, h);
    const code = box(row, codeW, h);
    txt(code, r.label, 11, "mono", p.fg);
    code.addSpacer();
    const track = box(row, barW, 4);
    track.cornerRadius = 2;
    track.backgroundColor = p.track;
    if (r.seconds >= 30) {
      const fill = box(track, Math.min(barW, Math.max(4, Math.round((barW * r.seconds) / base))), 4);
      fill.cornerRadius = 2;
      fill.backgroundColor = p.fg;
    }
    track.addSpacer();
    row.addSpacer(2);
    const t = box(row, timeW, h);
    t.addSpacer();
    txt(t, duration(r.seconds), 11, "regular", p.sub);
  });
  return rows.length * h + (rows.length - 1) * 7;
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
  if (f === "large" || f === "extraLarge") w.url = HISTORY_URL;

  if (f === "small") {
    // 24 hours x (4 pt bar + 2 pt gap) = 144 pt: the hour strip fills the
    // width exactly, so its edges line up with the ticker bars below.
    const iw = 144;
    const padX = Math.floor((W - iw) / 2);
    const padY = 14;
    const ih = H - 2 * padY;
    w.setPadding(padY, padX, padY, padX);
    const v = vbox(w, iw, ih);
    // the laptop icon instead of the word: "10h 12m" needs the width
    split(v, iw, 30, 24,
      (l) => txt(l, duration(data.active_seconds), 26, "semibold", p.fg),
      (r) => {
        const icon = r.addImage(SFSymbol.named("laptopcomputer").image);
        icon.imageSize = new Size(16, 16);
        icon.tintColor = p.sub;
      });
    v.addSpacer(8);
    chart(v, iw, 26, data, p, { gap: 2, scale: false, axis: false });
    v.addSpacer(10);
    tickerRows(v, iw, spread(data, labels), base, p);
    v.addSpacer();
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

    // left: the total on top, a low chart at the bottom (bottoms line up
    // with the last label row on the right)
    const left = vbox(row, leftW, ih);
    totalRow(left, leftW, 38, data, p, 32);
    left.addSpacer();
    chart(left, leftW, 48, data, p, { gap: 2, scale: false });

    row.addSpacer(gutter);
    const right = vbox(row, rightW, ih);
    header(right, rightW, 18, data, p, 13);
    right.addSpacer();
    labelColumn(right, rightW, piled(labels).slice(0, 3), 3, 10, base, p, ROW.normal);
    return w;
  }

  if (f === "large") {
    const pad = 16;
    const [iw, ih] = [W - 2 * pad, H - 2 * pad];
    w.setPadding(pad, pad, pad, pad);
    const r = ROW.normal;
    const listH = 5 * rowH(r) + 4 * 7;
    const G = ih - 16 - 2 - 38 - 6 - 10 - listH - (1 + 3 + 13 + 12);
    const v = vbox(w, iw, ih);
    header(v, iw, 16, data, p, 13);
    v.addSpacer(2);
    totalRow(v, iw, 38, data, p, 32, time);
    v.addSpacer(6);
    chart(v, iw, G, data, p, { gap: 2, scale: true });
    v.addSpacer();
    twoColumns(v, iw, labels, 5, 7, base, p, r);
    return w;
  }

  // extra large (iOS 26 portrait): like large, with the week in between
  const pad = 18;
  const [iw, ih] = [W - 2 * pad, H - 2 * pad];
  w.setPadding(pad, pad, pad, pad);
  const v = vbox(w, iw, ih);
  header(v, iw, 18, data, p, 14);
  v.addSpacer(2);
  totalRow(v, iw, 46, data, p, 40, time);
  v.addSpacer(6);
  chart(v, iw, 72, data, p, { gap: 3, scale: true });
  v.addSpacer();
  weekStrip(v, iw, data, p, 56);
  v.addSpacer();
  twoColumns(v, iw, labels, 5, 10, base, p, ROW.large);
  return w;
}

// "this week": one bar per day for the last 7 days (today brightest), the
// weekday letter under each, and the average of the earlier days. The laptop
// remembers each day's total, so this fills up over the first week.
function weekStrip(parent, w, d, p, H) {
  const todayKey = (() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
  })();
  let days = Array.isArray(d.week) && d.week.length ? d.week.slice(-7) : [{ day: todayKey, seconds: d.active_seconds }];
  while (days.length < 7) {
    const first = new Date(days[0].day + "T12:00:00");
    first.setDate(first.getDate() - 1);
    const key = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, "0")}-${String(first.getDate()).padStart(2, "0")}`;
    days = [{ day: key, seconds: null }, ...days];
  }
  const earlier = days.slice(0, -1).filter((x) => Number.isFinite(x.seconds) && x.seconds > 0);
  const avg = earlier.length ? "avg " + duration(earlier.reduce((a, x) => a + x.seconds, 0) / earlier.length) : "";
  const max = Math.max(1, ...days.map((x) => x.seconds || 0));

  split(parent, w, 16, avg ? room(avg, 12) : 0,
    (l) => txt(l, "this week", 12, "regular", p.sub),
    (r) => txt(r, avg, 12, "regular", p.sub));
  parent.addSpacer(6);

  const cw = Math.floor(w / 7);
  const barW = Math.min(20, cw - 18);
  const bars = box(parent, cw * 7, H);
  bars.bottomAlignContent();
  const letters = [];
  days.forEach((x, i) => {
    const isToday = i === days.length - 1;
    const sec = Number.isFinite(x.seconds) ? x.seconds : 0;
    const h = sec >= 60 ? Math.max(3, Math.round((H * sec) / max)) : 1;
    const col = box(bars, cw, h);
    col.addSpacer();
    const bar = box(col, sec >= 60 ? barW : barW, h);
    bar.cornerRadius = h > 3 ? 3 : 0;
    bar.backgroundColor = sec >= 60 ? (isToday ? p.fg : p.sub) : p.grid;
    col.addSpacer();
    letters.push({ t: "smtwtfs"[new Date(x.day + "T12:00:00").getDay()], isToday });
  });
  parent.addSpacer(4);
  const row = box(parent, cw * 7, 13);
  letters.forEach(({ t, isToday }) => {
    const b = box(row, cw, 13);
    b.addSpacer();
    txt(b, t, 11, isToday ? "medium" : "regular", isToday ? p.fg : p.sub);
    b.addSpacer();
  });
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
