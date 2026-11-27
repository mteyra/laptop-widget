// laptop-widget.js: today's laptop screen time, as a medium Scriptable widget.
//
// Reads GET <Worker URL>/laptop with "Authorization: Bearer <token>".
// URL and token live in Scriptable's Keychain; the first run in the app asks
// for them. Run the script in the app again to change them.
//
// Shows: today's total, the top 3 apps as bars, "updated HH:MM".
// Greyed out when the data is older than an hour (laptop asleep or off).
// If the phone is offline, the last fetched value is shown.
// Tap the widget: Scriptable opens, fetches fresh data and shows it.

const KEY_URL = "laptop-widget.url";
const KEY_TOKEN = "laptop-widget.token";
const STALE_MS = 60 * 60 * 1000;
const BAR_W = 150;

const fm = FileManager.local();
const CACHE = fm.joinPath(fm.cacheDirectory(), "laptop-widget.json");

const C = {
  bg: Color.dynamic(new Color("#ffffff"), new Color("#1c1c1e")),
  text: Color.dynamic(new Color("#000000"), new Color("#ffffff")),
  dim: Color.dynamic(new Color("#6e6e73"), new Color("#98989d")),
  bar: Color.dynamic(new Color("#007aff"), new Color("#0a84ff")),
  track: Color.dynamic(new Color("#e5e5ea"), new Color("#3a3a3c")),
  grey: Color.dynamic(new Color("#aeaeb2"), new Color("#636366")),
};

// ---- setup ----------------------------------------------------------------

function configured() {
  return Keychain.contains(KEY_URL) && Keychain.contains(KEY_TOKEN);
}

async function askForSettings() {
  const a = new Alert();
  a.title = "Laptop widget";
  a.message = "Worker URL and token. Saved in Scriptable's Keychain on this phone.";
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

// Returns { data, problem }: data is fresh or cached (or null), problem is a
// short reason shown in the widget when the fetch didn't work.
async function load() {
  const req = new Request(Keychain.get(KEY_URL));
  req.headers = { Authorization: `Bearer ${Keychain.get(KEY_TOKEN)}` };
  req.timeoutInterval = 15;
  try {
    const body = await req.loadJSON();
    const status = req.response.statusCode;
    if (status === 200) {
      fm.writeString(CACHE, JSON.stringify(body));
      return { data: body, problem: null };
    }
    const problem = status === 401 ? "wrong token" : status === 404 ? "no data yet" : `error ${status}`;
    return { data: cached(), problem };
  } catch (e) {
    return { data: cached(), problem: "offline" };
  }
}

// ---- formatting -----------------------------------------------------------

function duration(seconds) {
  const m = Math.round(seconds / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

function updatedLabel(date) {
  const df = new DateFormatter();
  const today = new Date().toDateString() === date.toDateString();
  df.dateFormat = today ? "HH:mm" : "EEE HH:mm";
  return `updated ${df.string(date)}`;
}

// ---- widget ---------------------------------------------------------------

function message(text) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  const t = w.addText(text);
  t.font = Font.mediumSystemFont(14);
  t.textColor = C.dim;
  t.centerAlignText();
  return w;
}

function build({ data, problem }) {
  if (!data) return message(problem === "wrong token" ? "Laptop: wrong token.\nRun the script in Scriptable to fix it." : `Laptop: ${problem || "no data"}`);

  const updated = new Date(data.updated_at);
  const stale = Date.now() - updated.getTime() > STALE_MS;
  const fg = stale ? C.grey : C.text;
  const sub = stale ? C.grey : C.dim;
  const bar = stale ? C.grey : C.bar;

  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(14, 16, 14, 16);
  w.url = URLScheme.forRunningScript() + "?refresh=1";
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  const row = w.addStack();
  row.centerAlignContent();

  // left: label, big total, updated
  const left = row.addStack();
  left.layoutVertically();
  const label = left.addText("LAPTOP");
  label.font = Font.semiboldSystemFont(11);
  label.textColor = sub;
  left.addSpacer(2);
  const total = left.addText(duration(data.active_seconds));
  total.font = Font.boldRoundedSystemFont(30);
  total.textColor = fg;
  total.minimumScaleFactor = 0.6;
  total.lineLimit = 1;
  left.addSpacer();
  const upd = left.addText(updatedLabel(updated) + (problem ? ` · ${problem}` : ""));
  upd.font = Font.systemFont(11);
  upd.textColor = sub;
  upd.lineLimit = 1;
  upd.minimumScaleFactor = 0.7;

  row.addSpacer();

  // right: top 3 apps as bars, relative to today's total
  const right = row.addStack();
  right.layoutVertically();
  const base = Math.max(data.active_seconds, ...data.top_apps.map((a) => a.seconds), 1);
  data.top_apps.forEach((app, i) => {
    if (i > 0) right.addSpacer(8);
    const line = right.addStack();
    line.size = new Size(BAR_W, 0);
    const name = line.addText(app.app);
    name.font = Font.mediumSystemFont(12);
    name.textColor = fg;
    name.lineLimit = 1;
    line.addSpacer();
    const time = line.addText(duration(app.seconds));
    time.font = Font.systemFont(12);
    time.textColor = sub;

    right.addSpacer(3);
    const track = right.addStack();
    track.size = new Size(BAR_W, 6);
    track.cornerRadius = 3;
    track.backgroundColor = C.track;
    const fill = track.addStack();
    fill.size = new Size(Math.max(6, Math.round((BAR_W * app.seconds) / base)), 6);
    fill.cornerRadius = 3;
    fill.backgroundColor = bar;
    track.addSpacer();
  });
  if (data.top_apps.length === 0) {
    const none = right.addText("no apps yet");
    none.font = Font.systemFont(12);
    none.textColor = sub;
  }
  return w;
}

// ---- main -----------------------------------------------------------------

if (config.runsInWidget) {
  Script.setWidget(configured() ? build(await load()) : message("Laptop: open Scriptable and run this script once to set it up."));
} else {
  const fromTap = args.queryParameters && args.queryParameters.refresh;
  let ready = configured();
  if (!ready) {
    ready = await askForSettings();
  } else if (!fromTap) {
    const menu = new Alert();
    menu.title = "Laptop widget";
    menu.addAction("Show widget");
    menu.addAction("Change URL and token");
    menu.addCancelAction("Cancel");
    const choice = await menu.present();
    if (choice === 1) ready = await askForSettings();
    if (choice === -1) ready = false;
  }
  if (ready) await build(await load()).presentMedium();
}
Script.complete();
