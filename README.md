# @songoao25/dsh-model-sync

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/forks)
[![Last commit](https://img.shields.io/github/last-commit/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/commits)
[![Issues](https://img.shields.io/github/issues/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/issues)

**English** | [简体中文](README.zh-CN.md)

**Keeps the model lists of your `llm-pi-ai` routes in sync with the providers, automatically, with a small status/update card in the DSH client.**

Why this exists: an `llm-pi-ai` route serves whatever model table its config declares. A hand-written `models` table freezes the day you type it, so new models never appear and dead models linger. This plugin re-syncs those tables from each provider's live listing (or the models.dev catalog) and writes the result back through the host config editor, so the next request already serves the fresh table. No restart, no manual table editing.

Chinese documentation: [README.zh-CN.md](README.zh-CN.md).

## What triggers a refresh

- **Startup** — about 2 s after the plugin loads. The old tables keep serving until the sync lands; startup never waits on the network.
- **Every 6 hours by default** (`intervalHours`), plus:
- **Credential changes** — when a credential reference updates, sync runs again about 5 s later (debounced).
- **Failure retry** — failed routes retry after 10 minutes, then 15/30/60/240 minutes (configurable via `retryMinutes`; 0 disables). Routes with no automatic source are skipped, not treated as failures.

To refresh immediately, click **Refresh now** in the plugin's settings card, ask the agent to run the `model_sync` tool with action=refresh, or toggle the plugin on the Plugins page (startup sync runs ~2 s after enable). The provider directory and catalog ids are read from the installed DSH at runtime, so ordinary DSH upgrades need no command from you; a brand-new pi-ai provider outside the bundled table is skipped until a plugin release refreshes the table (a route that sets its own `api` and `baseURL` still syncs live).

Writes go through `configEditor` (`editRow` / `insert` / `remove`). The loader applies them as volatile updates, so the next request already uses the new table. A write is atomic: if it fails, the whole change rolls back and the old table keeps serving. Full per-provider matrix (all 44 pi-ai providers, live/models.dev/not-refreshed): [docs/PROVIDER-COVERAGE.md](docs/PROVIDER-COVERAGE.md). The plugin only syncs routes configured in your profile; subscription/OAuth-only catalogs (openai-codex, github-copilot, …) follow DSH releases by design.

## Settings card: sync status, refresh, and updates

The package ships a small DSH client card (`dsh.client`, slot `plugins.bundle.config`, key `@songoao25/dsh-model-sync`) shown on the plugin's bundle page. It contains:

- **Sync status** — last sync time, route counts (refreshed / skipped / failed), up to five route errors, and a **Refresh now** button that runs the same sync as the `model_sync` tool.
- **Current parameters (read-only)** — interval, timeout, retry, route filters, `customRows` and `modelsDev`. Sync settings still come from the profile YAML (`model-sync` row); this page does not edit or rewrite config, and it is not a model browser.
- **Version & updates** — running/disk/latest version, last update failure or restart hint, update source, check state, and manual **Check for updates**, **Install update** and source/automatic-mode controls.

### How automatic updates choose an engine

Policy matches the update-kit v0.4.0 recommendation (details in [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md)):

1. **Registry install managed by the host** (DSH 0.2.2-rc.1+ with `pluginManager`): the plugin's scheduler calls DSH's official `listVersions` + `updateBundle`. DSH owns the package files, profile `package.json`, lockfile, compatibility checks and failure restoration. This is the default automatic path.
2. **Installs the host cannot manage** (old DSH without the update API, GitHub branch installs, etc.): fallback to the vendored self-updater, which replaces only files inside the package directory. Its **install-owner gate** refuses to write when the profile spec is pinned by the package manager (`github:`, `git+`, `link:`, exact version, dist-tag such as `beta`); range specs, `latest` and unmanaged copies may self-update. Updates are logged to `update-log.jsonl` and reported in the card.
3. **Official manual mode** (only selectable when the host manages the install): switching the update source to **Official manual only** stops this plugin's scheduler; use the card's manual check/install or the DSH Plugins page. Switching back to automatic reschedules a check shortly.
4. `link:` / `file:` and other unmanaged layouts are never automatically rewritten.

**Measured pnpm caveat (2026-12-26).** On a registry-installed profile pinned to `1.46.0`, the old in-place self-updater wrote `1.47.0` into `node_modules` while the profile dependency and `pnpm-lock.yaml` stayed at `1.46.0`; running `dsh plugin --profile web add dsh-gitgit@0.2.3` then triggered pnpm and silently restored the plugin files to `1.46.0`, while update state/log still claimed `1.47.0`. Registry pins are therefore updated through DSH's official bridge by default. GitHub branch/Git specs are exposed to the same package-manager reconciliation (registry pin measured; verify a branch install on its profile before enabling self-update there); the install-owner gate skips pinned specs regardless.

**First npm publish note.** `@songoao25/dsh-model-sync` is a brand-new scoped package; at the time of writing npm returns 404 for it. OIDC trusted publishing cannot create a brand-new package, so the very first release needs one manual publish by an `@songoao25` owner and a Trusted Publisher entry before tags can publish automatically. The workflow fails early with instructions instead of faking success. Exact steps and commands: [docs/RELEASE.md](docs/RELEASE.md).

## Where the models come from

Per route, in this priority order:

1. **The provider's live listing** — the route's own endpoint, when its protocol, base URL, and credential can be resolved.
2. **models.dev** — for routes with no live plan only. It enriches fields and adds catalog entries but never drives custom-row deletion (it has no apiGroup data). Routes with a live plan never fall back to a full models.dev rewrite when the live call fails; the old table is kept.
3. **Your configured entries** — kept as-is when no source produced a usable list.

Guardrails, so one bad response cannot wreck a table:

- Only chat models are admitted (embeddings, images, speech, and similar types are filtered out).
- An empty listing never rewrites a route. A listing with under 40% of your configured count is treated as partial and rejected.
- If the merged table equals the configured one, nothing is written.
- Routes sync one by one: one route failing keeps its old table and never blocks the others. Repeat failures are logged only on the first failure of a streak.

## How new models get in

A new id from upstream can enter a route's table directly when the route can infer its wire protocol: the id is known to the installed catalog, the route speaks a single protocol, or the route is hand-declared.

Multi-protocol catalog routes (for example `opencode-go`) are different: `models` entries carry no `api`, so a new id cannot be served inline. For those, the plugin creates a separate provider row per protocol, with an id like `model-sync-<provider>-<protocol-slug>` (for example `model-sync-opencode-go-openai`). When the upstream model disappears, the row is deleted automatically. If you delete the row by hand, the next sync rebuilds it.

One exception: a new id that only models.dev knows, with no `api` information anywhere, is skipped. It waits until a pi-ai release ships it in the built-in catalog.

## The HMR quirk (first install only)

Timers registered while a plugin is installed inside an HMR transaction inherit that transaction's context, and config writes from them are rejected with `HMR transactions cannot be nested`. The plugin runs its writes in a clean context (the HMR service's own store, with short retries) and falls back to a direct call when that service is missing. Even so, on the very first install the startup sync of that same boot may still wait for the next turn end or interval tick. After a restart, installs load outside a transaction and the quirk is gone.

## Credentials

- Keys are resolved only inside the host process, through `ctx.credentials.resolve(apiKeyEnv)`. Plaintext keys never land in your config, logs, or the cache file.
- If a route names `apiKeyEnv` and it does not resolve, the plugin skips that route's live listing. It never falls back to some other ambient key (same policy as `llm-pi-ai` itself).
- If a route names nothing, the plugin tries the catalog's own auth env names and the provider table's env hints, one by one.
- models.dev is fetched with a browser User-Agent (its Cloudflare layer refuses script-like agents; measured, not guessed). Provider listings use this plugin's own User-Agent. OpenCode routes also send an `x-opencode-session` header, as those endpoints ask for one.

## Coverage, honestly

Of the 44 providers in the pi-ai catalog:

- **28** refresh live by protocol — one listing protocol for the whole route.
- **5** refresh live through manual listing endpoints: `opencode`, `opencode-go`, `openrouter`, `fireworks`, `vercel-ai-gateway`.
- **11** cannot refresh live: pure-OAuth subscriptions (`openai-codex`, `google-ai-ultra`), account-filtered sets (`github-copilot`), templated deployment endpoints (Azure, Cloudflare), and non-listable protocols (Bedrock, Vertex, Mistral, Radius, and similar). Where a models.dev mirror exists those routes still refresh from the catalog; the rest follow DSH releases only.

The two native DeepSeek routes (`deepseek-official`, `deepseek-account`) are not touched. Their own adapters already follow upstream lists.

## Configuration

All sync defaults live in `cordis.patch.yml`. Override the `model-sync` row on the Plugins page, or override the row config by id in your profile patch:

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Set `false` to switch the plugin off (also disables the client card's endpoints) |
| `intervalHours` | `6` | Refresh cadence in hours; `0` = startup sync only |
| `timeoutMs` | `15000` | Per-request timeout |
| `retryMinutes` | `10` | First retry delay after failed routes (exponential backoff; `0` = off) |
| `routes` | `[]` | Empty = every configured `llm-pi-ai` route |
| `skipRoutes` | `[]` | Route keys to never touch |
| `customRows` | `true` | Separate provider rows for new models on multi-protocol catalog routes |
| `modelsDev` | `true` | Use models.dev as a fallback catalog source |
| `userAgent` | `dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)` | User-Agent for live listing requests |

Update source and automatic/manual mode are persisted in `update-state.json` in the plugin data directory and are controlled from the card or RPC, not from YAML. Update tuning env vars: `DSH_MODEL_SYNC_UPDATE_DELAY_MS` (first delay; default 30 s + 0–5 s jitter), `DSH_MODEL_SYNC_UPDATE_INTERVAL_MS` (default 6 h + 0–5 min jitter; `0` disables periodic checks), and `DSH_MODEL_SYNC_SELF_UPDATE=off` to disable the update controller.

## Install

Requires DSH `>=0.4.0-rc.2 <0.5` (`engines.dsh: ^0.4.0-rc.2`) and Node `>=22.13.0` (the vendored update-kit declares the same floor). DSH 0.3.x is no longer supported: 0.4 moved the timer service to `std:timer` and replaced route-local rejection checks with WebServer-owned admission.

From npm (once the first publish has happened — see [docs/RELEASE.md](docs/RELEASE.md)):

```sh
dsh plugin --profile desktop add @songoao25/dsh-model-sync@latest
```

Or on the DSH Plugins page add the scoped package name `@songoao25/dsh-model-sync`, or add this GitHub repository:

```text
https://github.com/songoao25/dsh-model-sync
```

`lib/` is committed, so a GitHub install needs no build step. For local/development installs and how to read the card, see [docs/INSTALL.md](docs/INSTALL.md).

### Migrating from the old unscoped install

- The npm package `dsh-model-sync@0.1.6` belongs to a different maintainer. Do not install it or confuse it with this package; this project publishes as `@songoao25/dsh-model-sync`.
- A previous install from this repository used the unscoped package name `dsh-model-sync`. Remove that old bundle on the Plugins page, then add `@songoao25/dsh-model-sync` (npm once published, or the GitHub URL). Keeping both would leave two copies competing for the same `model-sync` row.
- Kept stable across the rename: the tool name `model_sync`, the plugin row id `model-sync`, custom row ids `model-sync-*`, the data directory `~/.dsh/dsh-model-sync` (`~/.dsh/dsh-model-sync-<profile>` for non-desktop profiles), and cache/log format. Profile patch overrides keyed by row id `model-sync` continue to apply; re-check any override that referenced the old package name.

## Files it writes, and uninstalling

- `~/.dsh/dsh-model-sync/cache.json` — models.dev ETag, the catalog subset it fetched, and per-route summaries. Mode `0600`, directory `0700`. No keys, ever.
- `~/.dsh/dsh-model-sync/plugin.log` — append-only log mirror.
- `~/.dsh/dsh-model-sync/update-state.json`, `update-log.jsonl`, `update-backup/<version>/`, `update.lock`, `update-journal.json` — update preferences, audit log, rollback backups, cross-process lock and crash journal used by the vendored update-kit. Backups contain only the plugin's own previous package files (no credentials).
- Non-desktop profiles use `~/.dsh/dsh-model-sync-<profile>/` for the same files (including update state).

To uninstall, remove the bundle on the Plugins page. Note: custom rows the plugin created (`model-sync-*`) stay in your profile patch and keep working on their own after uninstall. Delete those rows by hand if you want them gone too. The data directory is not removed automatically; remove it only after uninstalling if you want to discard logs/cache/update state.

## Verification status

- Ran end-to-end on the author's machine (DSH 0.4.0-rc.2, real desktop profile): the bundle loaded with the updated `engines.dsh`, the startup sync refreshed `opencode-go` (29 models, +2 added, 3 new ids via custom rows), the `model_sync` tool returned a status summary, and the card RPC route answered 401 for an unauthenticated request.
- Unit tests cover listing parsing, merging, sync policy, status summaries, host RPC/config reads, update routing/install-owner gate/scheduler, and client card registration. `npm test` currently runs 186 tests.
- Not yet verified live: the client card's actual rendering inside the DSH desktop/Go GUI (the 0.4 slot contract and card bundle were checked statically), a real host `updateBundle` run against this scoped package (this profile's install is a GitHub/link spec, which the official bridge does not manage), and the first npm publish (package is new; see [docs/RELEASE.md](docs/RELEASE.md)). Update routing is tested with a stub host manager and stub registry/self-updater.

## More docs

- [docs/DESIGN.md](docs/DESIGN.md) — how it works, in detail
- [docs/INSTALL.md](docs/INSTALL.md) — install, migration and reading the card
- [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md) — update engines, install-owner gate, measured pnpm risk, env/state reference
- [docs/RELEASE.md](docs/RELEASE.md) — release-please, npm trusted publishing and the first-publish bootstrap
- [docs/DETAIL.md](docs/DETAIL.md) / [docs/DETAIL.zh.md](docs/DETAIL.zh.md) — plugin-page summary
- [CONTRIBUTING.md](CONTRIBUTING.md) — building and regenerating data
- [SECURITY.md](SECURITY.md) — key handling and vulnerability reports
- Chinese: [README.zh-CN.md](README.zh-CN.md)

## Community contributions

<!-- COMMUNITY-CREDITS:START -->

Thank you to everyone who has helped through code, reports, testing, ideas and thoughtful questions. Useful work can be recognized even when the original PR was not merged; these are not Git commit-author statistics.

No external contribution credits have been verified for this record yet. Useful issues and pull requests are welcome.

[Contribution records & evidence](CONTRIBUTORS.md) · [Contributing guide](CONTRIBUTING.md)

<!-- COMMUNITY-CREDITS:END -->

## License

Licensed under [MITNC-1.0](LICENSE) (MIT + No Claude): MIT-style terms for everyone except Anthropic, PBC and its affiliates.
