**What it does**

- Keeps every configured `llm-pi-ai` route's model list in sync with the provider — startup, every 6 hours, and retry with backoff after failures
- New, renamed, and retired models apply on the next request, no restart needed; a failed refresh keeps the old list
- Multi-protocol routes (e.g. OpenCode Go) get separate groups per wire protocol, so new models like Muse Ember 1.1 and DeepSeek V4.1 Flash Fast appear automatically
- Renamed models migrate your default model and sub-agent allowlist when the upstream canonical id matches

**Coverage**: 33 of 44 pi-ai providers refresh from live listings; 6 from the models.dev catalog; 5 subscription/OAuth-only catalogs follow DSH releases. Full matrix in the repo.

Manual refresh anytime: ask the agent to run `model_sync` with action=refresh. No commands to run, ever.

**Config** (optional, on the `model-sync` row): `enabled`, `intervalHours` (6), `timeoutMs` (15000), `retryMinutes` (10), `routes`, `skipRoutes`, `customRows`, `modelsDev`, `userAgent`.

Logs and cache: `~/.dsh/dsh-model-sync/` (`plugin.log`, `cache.json`). Your API keys stay in the DSH credential store — this plugin only resolves them in-host and never writes them anywhere.

Setup and internals: [install guide](https://github.com/songoao25/dsh-model-sync/blob/main/docs/INSTALL.md) · [design](https://github.com/songoao25/dsh-model-sync/blob/main/docs/DESIGN.md) · [provider coverage](https://github.com/songoao25/dsh-model-sync/blob/main/docs/PROVIDER-COVERAGE.md)
