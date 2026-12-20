# dsh-model-sync

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/forks)
[![Last commit](https://img.shields.io/github/last-commit/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/commits)
[![Issues](https://img.shields.io/github/issues/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/issues)

**English** | [简体中文](README.zh-CN.md)

**Keeps the model lists of your `llm-pi-ai` routes in sync with the providers, automatically.**

Why this exists: an `llm-pi-ai` route serves whatever model table its config
declares. A hand-written `models` table freezes the day you type it, so new
models never appear and dead models linger. This plugin re-syncs those
tables from each provider's live listing (or the models.dev catalog) and
writes the result back through the host config editor, so the next request
already serves the fresh table. No restart, no manual table editing.

Chinese documentation: [README.zh-CN.md](README.zh-CN.md).

## What triggers a refresh

- **Startup** — about 2 s after the plugin loads. The old tables keep
  serving until the sync lands; startup never waits on the network.
- **Every 6 hours by default** (`intervalHours`), plus:
- **Credential changes** — when a credential reference updates, sync runs
  again about 5 s later (debounced).
- **Failure retry** — failed routes retry after 10 minutes, then 15/30/60/240
  minutes (configurable via `retryMinutes`; 0 disables). Routes with no
  automatic source are skipped, not treated as failures.

To refresh immediately, ask the agent to run the `model_sync` tool with action=refresh (or toggle the plugin in the Plugins page — startup sync runs ~2 s after enable). Provider coverage is derived at runtime from the installed DSH catalog, so a DSH upgrade never requires you to run any command.

Writes go through `configEditor` (`editRow` / `insert` / `remove`). The
loader applies them as volatile updates, so the next request already
uses the new table. A write is atomic: if it fails, the whole change
rolls back and the old table keeps serving.

Full per-provider matrix (all 44 pi-ai providers, live/models.dev/not-refreshed): [docs/PROVIDER-COVERAGE.md](docs/PROVIDER-COVERAGE.md). The plugin only syncs routes configured in your profile; subscription/OAuth-only catalogs (openai-codex, github-copilot, …) follow DSH releases by design.

## Where the models come from

Per route, in this priority order:

1. **The provider's live listing** — the route's own endpoint, when its
   protocol, base URL, and credential can be resolved.
2. **models.dev** — for routes with no live plan only. It enriches fields and
   adds catalog entries but never drives custom-row deletion (it has no
   apiGroup data). Routes with a live plan never fall back to a full
   models.dev rewrite when the live call fails; the old table is kept.
3. **Your configured entries** — kept as-is when no source produced a
   usable list.

Guardrails, so one bad response cannot wreck a table:

- Only chat models are admitted (embeddings, images, speech, and similar
  types are filtered out).
- An empty listing never rewrites a route. A listing with under 40% of
  your configured count is treated as partial and rejected.
- If the merged table equals the configured one, nothing is written.
- Routes sync one by one: one route failing keeps its old table and
  never blocks the others. Repeat failures are logged only on the first
  failure of a streak.

## How new models get in

A new id from upstream can enter a route's table directly when the route
can infer its wire protocol: the id is known to the installed catalog,
the route speaks a single protocol, or the route is hand-declared.

Multi-protocol catalog routes (for example `opencode-go`) are different:
`models` entries carry no `api`, so a new id cannot be served inline.
For those, the plugin creates a separate provider row per protocol, with
an id like `model-sync-<provider>-<protocol-slug>` (for example
`model-sync-opencode-go-openai`). When the upstream model disappears,
the row is deleted automatically. If you delete the row by hand, the
next sync rebuilds it.

One exception: a new id that only models.dev knows, with no `api`
information anywhere, is skipped. It waits until a pi-ai release ships
it in the built-in catalog.

## The HMR quirk (first install only)

Timers registered while a plugin is installed inside an HMR transaction
inherit that transaction's context, and config writes from them are
rejected with `HMR transactions cannot be nested`. The plugin runs its
writes in a clean context (the HMR service's own store, with short
retries) and falls back to a direct call when that service is missing.
Even so, on the very first install the startup sync of that same boot
may still wait for the next turn end or interval tick. After a restart,
installs load outside a transaction and the quirk is gone.

## Credentials

- Keys are resolved only inside the host process, through
  `ctx.credentials.resolve(apiKeyEnv)`. Plaintext keys never land in your
  config, logs, or the cache file.
- If a route names `apiKeyEnv` and it does not resolve, the plugin skips
  that route's live listing. It never falls back to some other ambient key
  (same policy as `llm-pi-ai` itself).
- If a route names nothing, the plugin tries the catalog's own auth env
  names and the provider table's env hints, one by one.
- models.dev is fetched with a browser User-Agent (its Cloudflare layer
  refuses script-like agents; measured, not guessed). Provider listings
  use this plugin's own User-Agent. OpenCode routes also send an
  `x-opencode-session` header, as those endpoints ask for one.

## Coverage, honestly

Of the 44 providers in the pi-ai catalog:

- **28** refresh live by protocol — one listing protocol for the whole route.
- **5** refresh live through manual listing endpoints: `opencode`,
  `opencode-go`, `openrouter`, `fireworks`, `vercel-ai-gateway`.
- **11** cannot refresh live: pure-OAuth subscriptions (`openai-codex`,
  `google-ai-ultra`), account-filtered sets (`github-copilot`), templated
  deployment endpoints (Azure, Cloudflare), and non-listable protocols
  (Bedrock, Vertex, Mistral, Radius, and similar). Where a models.dev
  mirror exists those routes still refresh from the catalog; the rest
  follow DSH releases only.

The two native DeepSeek routes (`deepseek-official`, `deepseek-account`)
are not touched. Their own adapters already follow upstream lists.

## Configuration

All defaults live in `cordis.patch.yml`. Override the `model-sync` row on
the Plugins page, or override the whole row config by id in your profile
patch:

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Set `false` to switch the plugin off |
| `intervalHours` | `6` | Refresh cadence in hours; `0` = startup sync only |
| `timeoutMs` | `15000` | Per-request timeout |
| `routes` | `[]` | Empty = every configured `llm-pi-ai` route |
| `skipRoutes` | `[]` | Route keys to never touch |
| `customRows` | `true` | Separate provider rows for new models on multi-protocol catalog routes |
| `modelsDev` | `true` | Use models.dev as a fallback catalog source |
| `userAgent` | `dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)` | User-Agent for live listing requests |

## Install

Requires DSH `>=0.3.0-rc.2 <0.4` (`engines.dsh: ^0.3.0-rc.2`).

On the DSH Plugins page, add this GitHub repository:

```text
https://github.com/songoao25/dsh-model-sync
```

`lib/` is committed, so a GitHub install needs no build step. For a local
checkout install and all details, see [docs/INSTALL.md](docs/INSTALL.md).

## Files it writes, and uninstalling

- `~/.dsh/dsh-model-sync/cache.json` — models.dev ETag, the catalog subset
  it fetched, and per-route summaries. Mode `0600`, directory `0700`.
  No keys, ever.
- `~/.dsh/dsh-model-sync/plugin.log` — append-only log mirror.

To uninstall, remove the bundle on the Plugins page. Note: custom rows
the plugin created (`model-sync-*`) stay in your profile patch and keep
working on their own after uninstall. Delete those rows by hand if you
want them gone too.

## Verification status

- Ran end-to-end on the author's machine (DSH 0.3.0-rc.2, real profile):
  `opencode-go` synced at startup — main table refreshed and a Fast
  custom row activated.
- Unit tests cover listing parsing, merging, and the sync policy.

## More docs

- [docs/DESIGN.md](docs/DESIGN.md) — how it works, in detail
- [docs/INSTALL.md](docs/INSTALL.md) — install and configuration
- [CONTRIBUTING.md](CONTRIBUTING.md) — building and regenerating data
- [SECURITY.md](SECURITY.md) — key handling and vulnerability reports
- Chinese: [README.zh-CN.md](README.zh-CN.md)

License: MITNC-1.0 (MIT + No Claude).

## License

This project, like all of the author's open-source projects, is licensed under [MITNC-1.0 (MIT + No Claude)](LICENSE).
