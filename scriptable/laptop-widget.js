// laptop-widget.js: today's laptop screen time, as a Scriptable widget (v2).
//
// Reads GET <Worker URL>/laptop with "Authorization: Bearer <token>".
// URL and token live in Scriptable's Keychain. They are asked for on the
// first run in the app, and again whenever the Worker says the token is wrong.
//
// Medium (about 2:1): total, change vs. yesterday at the same time, today's
//   hours as bars, "● HH:MM" updated time at the end of the chart; top 4 labels.
// Large (almost square): the same on top, then the top 10 labels in two columns.
// Greyed out when the data is older than an hour. Offline: last fetched value.
// Tap with "When Interacting: Run Script": fetches fresh data and shows it.

const KEY_URL = "laptop-widget.url";
const KEY_TOKEN = "laptop-widget.token";
const STALE_MS = 60 * 60 * 1000;

const fm = FileManager.local();
const CACHE = fm.joinPath(fm.cacheDirectory(), "laptop-widget.json");

const dyn = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const C = {
  bg: dyn("#ffffff", "#111111"),
  text: dyn("#000000", "#ffffff"),
  dim: dyn("#6e6e73", "#8e8e93"),
  bar: dyn("#1c1c1e", "#f2f2f7"),
  track: dyn("#e5e5ea", "#2c2c2e"),
  grey: dyn("#aeaeb2", "#48484a"),
};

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

// v1 data (top_apps only) still renders.
function labelsOf(d) {
  if (Array.isArray(d.labels)) return d.labels;
  return (d.top_apps || []).map((a) => ({ label: a.app, seconds: a.seconds }));
}

// ---- formatting -----------------------------------------------------------

function duration(seconds) {
  const m = Math.round(seconds / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

function delta(d) {
  if (d.yesterday_seconds === null || d.yesterday_seconds === undefined) return null;
  const diff = d.active_seconds - d.yesterday_seconds;
  if (Math.abs(diff) < 60) return "±0m";
  return (diff > 0 ? "+" : "−") + duration(Math.abs(diff));
}

function clock(date) {
  const df = new DateFormatter();
  df.dateFormat = new Date().toDateString() === date.toDateString() ? "HH:mm" : "EEE HH:mm";
  return df.string(date);
}

function text(stack, value, font, color) {
  const t = stack.addText(value);
  t.font = font;
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}

// ---- pieces ---------------------------------------------------------------

function header(stack, d, colors, width) {
  const row = stack.addStack();
  row.size = new Size(width, 0);
  row.centerAlignContent();
  const icon = row.addImage(SFSymbol.named("laptopcomputer").image);
  icon.imageSize = new Size(14, 14);
  icon.tintColor = colors.sub;
  row.addSpacer(5);
  text(row, "Laptop", Font.systemFont(13), colors.sub);
  row.addSpacer();
  const change = delta(d);
  if (change) text(row, change, Font.systemFont(13), colors.sub);
}

// 24 bars, one per hour of today; a full hour fills the height.
function chart(stack, d, colors, width, height, updated, problem) {
  const hourly = Array.isArray(d.hourly) ? d.hourly : null;
  const gap = width > 200 ? 3 : 2;
  const barW = Math.floor((width - 23 * gap) / 24);
  const w = barW * 24 + gap * 23;

  if (hourly) {
    const bars = stack.addStack();
    bars.size = new Size(w, height);
    bars.bottomAlignContent();
    hourly.forEach((sec, i) => {
      if (i > 0) bars.addSpacer(gap);
      const h = Math.round((height * Math.min(sec, 3600)) / 3600);
      const bar = bars.addStack();
      bar.size = new Size(barW, h > 0 ? Math.max(2, h) : 0.01);
      bar.cornerRadius = Math.min(2, barW / 2);
      bar.backgroundColor = h > 0 ? colors.bar : C.bg;
    });
    const axis = stack.addStack();
    axis.size = new Size(w, 1);
    axis.backgroundColor = C.track;
  }

  stack.addSpacer(4);
  const labels = stack.addStack();
  labels.size = new Size(w, 0);
  labels.centerAlignContent();
  const small = Font.systemFont(11);
  if (hourly) {
    text(labels, "0", small, colors.sub);
    labels.addSpacer();
    text(labels, "12", small, colors.sub);
    labels.addSpacer();
  }
  text(labels, "● " + clock(updated) + (problem ? ` · ${problem}` : ""), small, colors.sub);
}

function labelRow(stack, item, base, colors, width) {
  const line = stack.addStack();
  line.size = new Size(width, 0);
  text(line, item.label, Font.mediumSystemFont(14), colors.fg).minimumScaleFactor = 0.8;
  line.addSpacer(4);
  text(line, duration(item.seconds), Font.systemFont(14), colors.sub);
  stack.addSpacer(4);
  const track = stack.addStack();
  track.size = new Size(width, 5);
  track.cornerRadius = 2.5;
  track.backgroundColor = C.track;
  const fill = track.addStack();
  fill.size = new Size(Math.max(5, Math.round((width * item.seconds) / base)), 5);
  fill.cornerRadius = 2.5;
  fill.backgroundColor = colors.bar;
  track.addSpacer();
}

function labelColumn(stack, items, base, colors, width, spacing) {
  const col = stack.addStack();
  col.layoutVertically();
  items.forEach((item, i) => {
    if (i > 0) col.addSpacer(spacing);
    labelRow(col, item, base, colors, width);
  });
  return col;
}

// ---- widgets --------------------------------------------------------------

function message(value) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  const t = w.addText(value);
  t.font = Font.mediumSystemFont(14);
  t.textColor = C.dim;
  t.centerAlignText();
  return w;
}

function build({ data, problem }, family) {
  if (!data) {
    return message(problem === "wrong token" ? "Laptop: wrong token.\nTap to enter it again." : `Laptop: ${problem || "no data"}`);
  }
  const updated = new Date(data.updated_at);
  const stale = Date.now() - updated.getTime() > STALE_MS;
  const colors = {
    fg: stale ? C.grey : C.text,
    sub: stale ? C.grey : C.dim,
    bar: stale ? C.grey : C.bar,
  };
  const labels = labelsOf(data);
  const base = Math.max(data.active_seconds, ...labels.map((l) => l.seconds), 1);

  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);

  if (family === "small") {
    w.setPadding(14, 14, 14, 14);
    header(w, data, colors, 130);
    w.addSpacer(4);
    text(w, duration(data.active_seconds), Font.semiboldSystemFont(30), colors.fg).minimumScaleFactor = 0.6;
    w.addSpacer();
    text(w, "● " + clock(updated), Font.systemFont(11), colors.sub);
    return w;
  }

  if (family === "large") {
    w.setPadding(16, 16, 16, 16);
    const inner = 306;
    header(w, data, colors, inner);
    w.addSpacer(2);
    text(w, duration(data.active_seconds), Font.semiboldSystemFont(36), colors.fg);
    w.addSpacer(8);
    chart(w, data, colors, inner, 64, updated, problem);
    w.addSpacer();
    const cols = w.addStack();
    cols.topAlignContent();
    labelColumn(cols, labels.slice(0, 5), base, colors, 145, 9);
    cols.addSpacer(16);
    labelColumn(cols, labels.slice(5, 10), base, colors, 145, 9);
    return w;
  }

  // medium
  w.setPadding(14, 16, 14, 16);
  const row = w.addStack();
  const left = row.addStack();
  left.layoutVertically();
  header(left, data, colors, 146);
  left.addSpacer(2);
  text(left, duration(data.active_seconds), Font.semiboldSystemFont(32), colors.fg).minimumScaleFactor = 0.7;
  left.addSpacer();
  chart(left, data, colors, 146, 34, updated, problem);
  row.addSpacer(18);
  labelColumn(row, labels.slice(0, 4), base, colors, 142, 7);
  return w;
}

// ---- main -----------------------------------------------------------------

if (config.runsInWidget) {
  Script.setWidget(configured() ? build(await load(), config.widgetFamily) : message("Laptop: tap to set up the widget."));
} else {
  let ready = configured() || (await askForSettings());
  let result = ready ? await load() : null;
  if (result && result.status === 401 && (await askForSettings("The Worker said the token is wrong."))) {
    result = await load();
  }
  if (result) await build(result, "medium").presentMedium();
}
Script.complete();
