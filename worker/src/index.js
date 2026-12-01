// laptop-widget Worker
//
//   PUT /laptop  the laptop stores today's summary (laptop-widget-push)
//   GET /laptop  the Scriptable widget reads it, with the council's health
//                minutes as "health" when there are any (MP19)
//
// Both need "Authorization: Bearer <TOKEN>". TOKEN is a Worker secret, never
// in this repository. Without a valid token every request gets 401; with one,
// anything but GET/PUT /laptop gets 404.

const KEY = "laptop";
const HEALTH_KEY = "health"; // written by the council's Worker (secretary), read only here
const MAX_BODY = 8192; // bytes; the real summary is about 700

export default {
  async fetch(request, env) {
    if (!(await authorized(request, env))) {
      return json({ error: "unauthorized" }, 401);
    }

    const { pathname } = new URL(request.url);
    if (pathname !== "/laptop") return json({ error: "not found" }, 404);

    if (request.method === "GET") {
      const stored = await env.KV.get(KEY);
      if (stored === null) return json({ error: "no data yet" }, 404);
      // the health row (MP19, D133 in agentic-secretary): the council writes
      // today's health minutes into the same store as "health"; the widget
      // gets them with the laptop's summary
      const health = await env.KV.get(HEALTH_KEY);
      if (health === null) return new Response(stored, { headers: jsonHeaders });
      return new Response(JSON.stringify({ ...JSON.parse(stored), health: JSON.parse(health) }), { headers: jsonHeaders });
    }

    if (request.method === "PUT") {
      const body = await request.text();
      if (body.length > MAX_BODY) return json({ error: "too large" }, 413);
      let summary;
      try {
        summary = clean(JSON.parse(body));
      } catch (err) {
        return json({ error: `bad summary: ${err.message}` }, 400);
      }
      await env.KV.put(KEY, JSON.stringify(summary));
      return json({ ok: true });
    }

    return json({ error: "not found" }, 404);
  },
};

// Keep only the fields the widget shows, so nothing else (window titles,
// URLs, unlisted sites) can end up stored here even if a client sends it.
// top_apps (the top 3 labels) keeps the v1 widget working.
function clean(s) {
  const count = (n, max) => Number.isFinite(n) && n >= 0 && n <= max;
  if (!count(s?.active_seconds, 86400)) throw new Error("active_seconds");
  if (typeof s.updated_at !== "string" || isNaN(Date.parse(s.updated_at))) {
    throw new Error("updated_at");
  }
  if (!Array.isArray(s.labels) || s.labels.length > 12) throw new Error("labels");
  const labels = s.labels.map((l) => {
    if (typeof l?.label !== "string" || !l.label || l.label.length > 40 || !count(l.seconds, 86400)) {
      throw new Error("labels entry");
    }
    return { label: l.label, seconds: Math.round(l.seconds) };
  });
  if (!Array.isArray(s.hourly) || s.hourly.length !== 24 || !s.hourly.every((h) => count(h, 3600))) {
    throw new Error("hourly");
  }
  if (s.yesterday_seconds !== undefined && !count(s.yesterday_seconds, 86400)) {
    throw new Error("yesterday_seconds");
  }
  // optional: the last 7 days, oldest first; seconds is null for unknown days
  let week;
  if (s.week !== undefined) {
    if (!Array.isArray(s.week) || s.week.length > 7) throw new Error("week");
    week = s.week.map((x) => {
      if (typeof x?.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x.day)) throw new Error("week day");
      if (x.seconds !== null && !count(x.seconds, 86400)) throw new Error("week seconds");
      return { day: x.day, seconds: x.seconds === null ? null : Math.round(x.seconds) };
    });
  }
  return {
    active_seconds: Math.round(s.active_seconds),
    labels,
    hourly: s.hourly.map(Math.round),
    yesterday_seconds: s.yesterday_seconds === undefined ? null : Math.round(s.yesterday_seconds),
    updated_at: s.updated_at,
    ...(week ? { week } : {}),
    top_apps: labels.slice(0, 3).map((l) => ({ app: l.label, seconds: l.seconds })),
  };
}

// Compare SHA-256 digests in constant time, so response timing doesn't leak
// how much of a guessed token was right.
async function authorized(request, env) {
  const header = request.headers.get("Authorization") || "";
  if (!env.TOKEN || !header.startsWith("Bearer ")) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(header.slice(7))),
    crypto.subtle.digest("SHA-256", enc.encode(env.TOKEN)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

const jsonHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: jsonHeaders });
}
