**What it does**

- Keeps every configured `llm-pi-ai` route's model list in sync with the provider — startup, every 6 hours, and retry with backoff after failures
- New, renamed, and retired models apply on the next request, no restart needed; a failed refresh keeps the old list
- Multi-protocol routes (e.g. OpenCode Go) get separate groups per wire protocol, so new models like Muse Ember 1.1 and DeepSeek V4.1 Flash Fast appear automatically
- Renamed models migrate your default model and sub-agent allowlist when the upstream canonical id matches
- Adds a compact DSH client card on the plugin's bundle page: sync status (last sync, ok/skipped/failed route counts and error summary), **Refresh now**, read-only view of the active YAML parameters, and version/update status with update-source, automatic/check-only mode, **Check for updates** and **Install update** controls

**Updates**: host-managed registry installs use DSH official `updateBundle` (scheduled by this plugin, with profile/lockfile kept consistent); host-unmanaged installs fall back to the bundled self-updater behind the install-owner gate (pinned `github:`/`git+`/`link:`/exact/tag sources are skipped). Official manual mode is selectable when the host manages the install. Sync parameters still live in the profile YAML; the card is read-only for them.

**Package**: `@songoao25/dsh-model-sync` (npm, once published; first publish bootstrap in docs/RELEASE.md) or [GitHub](https://github.com/songoao25/dsh-model-sync).

**Coverage**: 33 of 44 pi-ai providers refresh from live listings; 6 from the models.dev catalog; 5 subscription/OAuth-only catalogs follow DSH releases. Full matrix in the repo.

Manual refresh anytime: click **Refresh now** on the plugin card, or ask the agent to run `model_sync` with action=refresh.

**Config** (optional, on the `model-sync` row): `enabled`, `intervalHours` (6), `timeoutMs` (15000), `retryMinutes` (10), `routes`, `skipRoutes`, `customRows`, `modelsDev`, `userAgent`.

Logs, cache and update state: `~/.dsh/dsh-model-sync/` (`plugin.log`, `cache.json`, `update-state.json`, `update-log.jsonl`, `update-backup/`). Update backups contain only this plugin's previous package files. Your API keys stay in the DSH credential store — this plugin only resolves them in-host and never writes them anywhere.

Setup and internals: [install guide](https://github.com/songoao25/dsh-model-sync/blob/main/docs/INSTALL.md) · [update kit](https://github.com/songoao25/dsh-model-sync/blob/main/docs/UPDATE-KIT.md) · [release process](https://github.com/songoao25/dsh-model-sync/blob/main/docs/RELEASE.md) · [design](https://github.com/songoao25/dsh-model-sync/blob/main/docs/DESIGN.md)
