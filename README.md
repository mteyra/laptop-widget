# laptop-widget

My laptop's screen time on my iPhone home screen, next to Apple's Screen Time widget.

```
NixOS laptop                      Cloudflare Worker (free)         iPhone
laptop-widget-push  --PUT-->      /laptop  (one KV key)  <--GET--  Scriptable widget
every 5 min if changed,                                             scriptable/laptop-widget.js
and before suspend
```

What leaves the laptop: today's active seconds, the top 10 labels with seconds, active seconds per hour, yesterday's active time up to the same clock time, the last 7 days' totals, and the time of the update. Labels come from nixcare's fixed list: listed sites (claude.ai, YouTube, GitHub, StudOn), Claude Code, kitty-shell, otherwise the app name. No window titles, URLs or unlisted sites; the Worker also drops any other field it receives.

## Worker (`worker/`)

- `PUT /laptop` stores the summary, `GET /laptop` returns it.
- Every request needs `Authorization: Bearer <TOKEN>`. Without it: 401. Any other path or method: 404.
- Bindings: KV namespace `KV`, secret `TOKEN`. The token is never in this repository.

Set up by hand in the Cloudflare dashboard:

1. Workers KV → create a namespace `laptop-widget`.
2. Workers & Pages → Create → Hello World → Deploy → Edit code → paste `worker/src/index.js` → Deploy.
3. Worker → Settings → Bindings → KV namespace, variable name `KV`, namespace `laptop-widget`.
4. Worker → Settings → Variables and Secrets → Secret `TOKEN`.

Or with wrangler (`nix shell nixpkgs#wrangler`): put your namespace ID in `worker/wrangler.toml`, then `wrangler deploy` and `wrangler secret put TOKEN` in `worker/`.

Test locally without an account: `wrangler dev --local --var TOKEN:test` in `worker/`.

## Laptop

`laptop-widget-push` and its timer live in my NixOS config ([mteyra/nixos-config](https://github.com/mteyra/nixos-config)). It runs nixcare's `laptop-report --json` for today since midnight every 5 minutes and sends the summary only when the active time changed (about 80–140 KV writes a day; the free plan allows 1,000); the token is read at run time from `~/.secrets/laptop-widget.token`.

## Phone (`scriptable/`)

`laptop-widget.js` for [Scriptable](https://scriptable.app):

- **Small:** the total with a laptop icon, a slim 24-hour strip (gridlines, dashed lines every 6 h), and the day's split as three ticker rows that add up to the total: **PRJ** (all AIs: claude.ai, claude-code, codex, chatgpt.com, gemini, antigravity; plus github, kitty-shell, vscode), **FUN** (youtube, hdtoday), **OTH** (everything else). `SPREAD` at the top of the script.
- **Medium:** the total and today's hours with gridlines on the left; "laptop", the change and the top 3 piled on the right.
- **Large:** total and update time, today's hours with gridlines and a 0 / 30m / 60m scale, and the top 10 labels in two columns (not piled).
- **Extra large** (iOS 26 portrait): like large, plus "this week": a bar per day for the last 7 days with the average of the earlier days. The laptop remembers each day's total, so the week fills up over its first 7 days.
- Every box has a fixed size, so nothing shrinks or shifts. Colours differ only by transparency, so it also reads right in the iOS "clear" and "tinted" home-screen modes.
- Greyed out when the data is older than an hour; shows the last fetched value when the phone is offline.
- Set "When Interacting" to "Run Script": a tap opens Scriptable, fetches fresh data and shows it (Scriptable can't refresh without opening).

It asks for the Worker URL and token on first run (and again if the token is wrong) and keeps them in Scriptable's Keychain.

**Preview without a phone** (`scriptable/preview/`): runs the real script against stand-ins for Scriptable and draws all four sizes in dark, light, tinted and stale:

```fish
cd scriptable/preview
nix shell nixpkgs#nodejs-slim -c node render.mjs data/busy.json out/busy.html
firefox --headless --no-remote --profile (mktemp -d) --window-size=1500,2400 --screenshot $PWD/out/busy.png file://$PWD/out/busy.html
```
