// laptop-widget Worker
//
//   PUT /laptop  the laptop stores today's summary (laptop-widget-push)
//   GET /laptop  the Scriptable widget reads it
//
// Both need "Authorization: Bearer <TOKEN>". TOKEN is a Worker secret, never
// in this repository. Without a valid token every request gets 401; with one,
// anything but GET/PUT /laptop gets 404.

const KEY = "laptop";
const MAX_BODY = 4096; // bytes; the real summary is about 200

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
      return new Response(stored, { headers: jsonHeaders });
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
// URLs, sites) can end up stored here even if a client sends it.
function clean(s) {
  if (!Number.isFinite(s?.active_seconds)) throw new Error("active_seconds");
  if (!Array.isArray(s.top_apps) || s.top_apps.length > 3) throw new Error("top_apps");
  if (typeof s.updated_at !== "string" || isNaN(Date.parse(s.updated_at))) {
    throw new Error("updated_at");
  }
  return {
    active_seconds: Math.round(s.active_seconds),
    top_apps: s.top_apps.map((a) => {
      if (typeof a?.app !== "string" || a.app.length > 64 || !Number.isFinite(a.seconds)) {
        throw new Error("top_apps entry");
      }
      return { app: a.app, seconds: Math.round(a.seconds) };
    }),
    updated_at: s.updated_at,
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
