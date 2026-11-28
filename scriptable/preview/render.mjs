// Preview of scriptable/laptop-widget.js without a phone.
//
//   node render.mjs <data.json> [out.html]
//
// Runs the real widget script against stand-ins for Scriptable's API and
// writes an HTML page with all four widget sizes in four modes:
// dark, light, tinted (iOS "clear"/"tinted": colour dropped, transparency
// kept) and stale (data 2 h old). Screenshot it with
//   firefox --headless --screenshot out.png --window-size=1200,1700 file://…/out.html
//
// It approximates Scriptable's layout with CSS flexbox: fixed sizes, spacers
// and alignment carry over exactly; fonts are Inter instead of SF Pro.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [, , dataPath, outPath = path.join(here, "out", "preview.html")] = process.argv;
const script = fs.readFileSync(path.join(here, "..", "laptop-widget.js"), "utf8");
const baseData = JSON.parse(fs.readFileSync(dataPath, "utf8"));

// Measured on a 393 pt wide iPhone with iOS 26 (same table as the script).
const SIZES = { small: [164, 164], medium: [350, 162], large: [350, 350], extraLarge: [350, 534] };
const SF_WIDER = 1.08; // SF Pro runs wider than Inter: draw text a bit bigger to catch cut-offs

// ---- Scriptable stand-ins --------------------------------------------------

class Color {
  constructor(hex, alpha = 1) {
    this.hex = hex.replace("#", "");
    this.alpha = alpha;
  }
  static dynamic(light, dark) {
    return { light, dark, dynamic: true };
  }
}
const css = (c, mode) => {
  if (!c) return "transparent";
  if (c.dynamic) c = mode === "light" ? c.light : c.dark;
  let [r, g, b] = [0, 2, 4].map((i) => parseInt(c.hex.slice(i, i + 2), 16));
  if (mode === "tinted") [r, g, b] = [255, 255, 255]; // iOS keeps only the alpha
  return `rgba(${r},${g},${b},${c.alpha})`;
};

function node(kind) {
  return {
    kind, children: [], vertical: kind === "widget", align: "center",
    addStack() { const n = node("stack"); this.children.push(n); return n; },
    addText(value) { const t = { kind: "text", value, centerAlignText() { this.center = true; } }; this.children.push(t); return t; },
    addImage() { const i = { kind: "image" }; this.children.push(i); return i; },
    addSpacer(n) { this.children.push({ kind: "spacer", n }); },
    setPadding(t, l, b, r) { this.padding = [t, l, b, r]; },
    layoutVertically() { this.vertical = true; },
    layoutHorizontally() { this.vertical = false; },
    centerAlignContent() { this.align = "center"; },
    topAlignContent() { this.align = "flex-start"; },
    bottomAlignContent() { this.align = "flex-end"; },
    async presentMedium() {},
  };
}

const Font = new Proxy({}, {
  get: (_, name) => (size) => ({ size, mono: /Monospaced/.test(name), weight: /semibold/i.test(name) ? 600 : /medium/i.test(name) ? 500 : 400 }),
});

function scriptableGlobals(data, family, out) {
  return {
    Keychain: { contains: () => true, get: () => "x", set() {} },
    FileManager: { local: () => ({ cacheDirectory: () => "/c", joinPath: (a, b) => a + "/" + b, fileExists: () => false, readString: () => "", writeString() {} }) },
    Request: class { async loadJSON() { this.response = { statusCode: 200 }; return data; } },
    ListWidget: class { constructor() { return node("widget"); } },
    Color, Font, Size: class { constructor(w, h) { this.w = w; this.h = h; } },
    SFSymbol: { named: () => ({ image: {} }) },
    Device: { screenSize: () => ({ width: 393, height: 852 }) },
    DateFormatter: class {
      useNoDateStyle() {} useShortTimeStyle() { this.short = true; }
      string(d) {
        if (this.dateFormat === "EEE") return d.toLocaleDateString("en-US", { weekday: "short" });
        return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      }
    },
    URLScheme: { forRunningScript: () => "" },
    Alert: class {},
    config: { runsInWidget: true, widgetFamily: family },
    args: { queryParameters: {} },
    Script: { setWidget(w) { out.widget = w; }, complete() {} },
  };
}

async function render(data, family) {
  const out = {};
  const g = scriptableGlobals(data, family, out);
  await new Function(...Object.keys(g), `return (async () => {${script}\n})()`)(...Object.values(g));
  return out.widget;
}

// ---- HTML ------------------------------------------------------------------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

function html(n, mode, parentVertical) {
  if (n.kind === "spacer") {
    const dim = parentVertical ? "height" : "width";
    return n.n === undefined || n.n === null
      ? `<div style="flex:1 1 0;min-${dim}:0"></div>`
      : `<div style="flex:0 0 ${n.n}px;${dim}:${n.n}px"></div>`;
  }
  if (n.kind === "text") {
    const f = n.font || { size: 17, weight: 400 };
    return `<span style="${f.mono ? "font-family:'DejaVu Sans Mono',monospace;" : ""}font-size:${(f.size * SF_WIDER).toFixed(1)}px;font-weight:${f.weight};color:${css(n.textColor, mode)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto;line-height:1.2;${n.center ? "text-align:center;" : ""}">${esc(n.value)}</span>`;
  }
  if (n.kind === "image") {
    const s = n.imageSize ? n.imageSize.w : 15;
    return `<svg width="${s}" height="${s}" viewBox="0 0 16 16" style="flex:none"><rect x="3" y="3.5" width="10" height="7" rx="1" fill="none" stroke="${css(n.tintColor, mode)}" stroke-width="1.2"/><path d="M1.5 12.5h13" stroke="${css(n.tintColor, mode)}" stroke-width="1.2"/></svg>`;
  }
  const st = [
    "display:flex", `flex-direction:${n.vertical ? "column" : "row"}`, `align-items:${n.align}`,
    "flex:none", "box-sizing:border-box", "overflow:hidden",
  ];
  if (n.size) {
    if (n.size.w > 0) st.push(`width:${n.size.w}px`);
    if (n.size.h > 0) st.push(`height:${n.size.h}px`);
  }
  if (n.cornerRadius) st.push(`border-radius:${n.cornerRadius}px`);
  if (n.backgroundColor) st.push(`background:${css(n.backgroundColor, mode)}`);
  return `<div style="${st.join(";")}">${n.children.map((c) => html(c, mode, n.vertical)).join("")}</div>`;
}

function widgetHtml(w, family, mode) {
  const [W, H] = SIZES[family];
  const [t, l, b, r] = w.padding || [16, 16, 16, 16];
  const bg = mode === "tinted" ? "rgba(20,20,35,0.55)" : css(w.backgroundColor, mode);
  const inner = w.children.map((c) => html(c, mode, true)).join("");
  return `<div class="w" style="width:${W}px;height:${H}px;background:${bg};padding:${t}px ${r}px ${b}px ${l}px;">${inner}</div>`;
}

const modes = ["dark", "light", "tinted", "stale"];
const staleData = { ...baseData, updated_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString() };
const freshData = { ...baseData, updated_at: new Date().toISOString() };

let body = "";
for (const mode of modes) {
  const data = mode === "stale" ? staleData : freshData;
  const look = mode === "stale" ? "dark" : mode;
  const cells = [];
  for (const family of ["small", "medium", "large", "extraLarge"]) {
    cells.push(`<div><div class="cap">${family}</div>${widgetHtml(await render(data, family), family, look)}</div>`);
  }
  body += `<h2>${mode}</h2><div class="row">${cells.join("")}</div>`;
}

const page = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:24px;background:${"#2b2d4a"};background:linear-gradient(135deg,#1b1c33,#4a4e7a);font-family:Inter,system-ui,sans-serif;color:#ccd}
h2{font-weight:500;font-size:14px;margin:18px 0 8px}
.row{display:flex;gap:24px;align-items:flex-start}
.cap{font-size:11px;margin-bottom:4px;opacity:.7}
.w{box-sizing:border-box;border-radius:22px;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden}
</style>${body}`;
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, page);
console.log(outPath);
