# laptop-widget

My laptop's screen time on my iPhone home screen, next to Apple's Screen Time widget.

```
NixOS laptop                      Cloudflare Worker (free)         iPhone
laptop-widget-push  --PUT-->      /laptop  (one KV key)  <--GET--  Scriptable widget
every 15 min (systemd timer)                                       scriptable/laptop-widget.js
```

What leaves the laptop: today's active seconds, the top 3 app names with seconds, and the time of the update. No window titles, URLs or sites; the Worker also drops any other field it receives.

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

`laptop-widget-push` and its timer live in my NixOS config ([mteyra/nixos-config](https://github.com/mteyra/nixos-config)). It runs nixcare's `laptop-report --json` for today since midnight and sends the summary; the token is read at run time from `~/.secrets/laptop-widget.token`.

## Phone (`scriptable/`)

`laptop-widget.js` for [Scriptable](https://scriptable.app): a medium widget with today's total, the top 3 apps and "updated HH:MM", greyed out when the data is older than an hour. It asks for the Worker URL and token on first run and keeps them in Scriptable's Keychain.
