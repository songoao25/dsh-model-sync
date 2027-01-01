# Changelog

All notable changes to this project are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.9.0](https://github.com/songoao25/dsh-model-sync/compare/v0.8.0...v0.9.0) (2027-01-01)


### ⚠ BREAKING CHANGES

* DSH 0.4 moved the timer service to std:timer and removed connection.requestRejection; this bundle now requires DSH >=0.4.0-rc.2 <0.5.

### Bug Fixes

* adapt to DSH 0.4.0-rc.2 ([#5](https://github.com/songoao25/dsh-model-sync/issues/5)) ([cc56fbf](https://github.com/songoao25/dsh-model-sync/commit/cc56fbf625acf75b13879a3b30daf52f4e808518))

## [0.8.0](https://github.com/songoao25/dsh-model-sync/compare/v0.7.1...v0.8.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* the npm package name changes from dsh-model-sync to @songoao25/dsh-model-sync. The npm dsh-model-sync package is maintained by someone else; remove an old unscoped install from this repo before adding the scoped package.

### Features

* rename to @songoao25/dsh-model-sync, add update adapter and client card ([#1](https://github.com/songoao25/dsh-model-sync/issues/1)) ([51c8f12](https://github.com/songoao25/dsh-model-sync/commit/51c8f12c004527acaff15aa45905c46b3debdfc2))

## [0.7.1] - 2026-12-17

### Changed

- Plugin icon redrawn in the official light style (pale rounded tile, blue line sync glyph) to match the built-in plugin list.

## [0.7.0] - 2026-12-17

### Added

- `model_sync` tool: `refresh` runs a sync immediately, `status` reads the last result. Registered as a plain-object tool definition (no host package dependency); if registration is rejected by a host, scheduled syncs are unaffected.
- Runtime provider derivation: providers missing from the bundled table derive their listing plan from the live catalog at sync time, and runtime directory endpoints take precedence over generated-table endpoints. A DSH/pi-ai upgrade no longer requires running the generator by hand (regeneration remains a maintainer task for models.dev/alias mappings).

## [0.6.0] - 2026-12-16

### Added / Fixed

- Catalog trust anchor: catalog-route listings below half the installed catalog size are rejected as partial, stopping gradual-shrink ratcheting across cycles.
- Loopback/IP endpoint hosts are compared by full host instead of registrable domain in custom-row domain pinning.
- Documented manual refresh (toggle the plugin in the Plugins page) and why a host tool registration was not adopted.

## [0.5.1] - 2026-12-16

### Fixed

- Cache/log directory is per-profile (non-desktop profiles get `dsh-model-sync-<profile>`), so identities/etag state no longer cross-contaminates between profiles sharing one `DSH_HOME`. Desktop keeps the legacy `dsh-model-sync` path.

## [0.5.0] - 2026-12-16

Independent adversarial audit (trust / runtime / long-run) fixes:

- Custom-row endpoints are validated (`saneHttpsBaseURL`: https or loopback http, no userinfo/query/fragment) and pinned to the listing's registrable domain, so a hostile listing cannot redirect a copied credential reference off-domain.
- Named-but-unresolved credentials no longer fall through to keyless listing adoption.
- Live listings are deduped (case-insensitive) before trust checks with a 5000-model cap; deprecated/non-chat types (embeddings, reranking, evaluation, realtime, extraction) filtered case-insensitively; image modalities restricted to known raster corrigible types; `maxTokens > contextWindow` dropped.
- Slug-prefix collision fixed: stale custom-row cleanup verifies the row's own provider/api mapping (opencode vs opencode-go). Custom rows now write before the dictionary; deleted routes are never resurrected by a racing write.
- Migration failures no longer advance cached identities (renames stay retryable); credential/discover calls time out; ALS escape re-resolves the HMR service per write and stops after dispose; cache writes are atomic and version-checked; plugin.log rotates at 1 MiB.
- Manual-listing providers (OpenRouter/Fireworks) synthesize apiGroup from the listing plan so new ids can land; models differing only by endpoint no longer collide silently; reasoning efforts union instead of narrowing; lib drift guarded by test.

## [0.4.1] - 2026-12-16

### Fixed

- Plugin detail page no longer embeds the full design document; it points to short `docs/DETAIL.md` / `docs/DETAIL.zh.md` summaries instead.

## [0.4.0] - 2026-12-16

Second adversarial round: provider coverage matrix for all 44 pi-ai providers (33 live-first, 6 models.dev-only, 5 follow DSH releases), writer-lock timeout retries, models.dev 304-without-cache unconditional refetch, templated baseURL live guard, models.dev canonical identities.

## [0.3.3] - 2026-12-16

### Fixed

- Custom row display names now prefer the provider table's friendly name (`OpenCode Go`) over the configurable-provider directory's raw id.

## [0.3.2] - 2026-12-16

### Fixed

- `compat.thinkingFormat` from upstream is now only written on `openai-completions` custom rows. Writing it onto catalog survivors whose protocol is Anthropic Messages made DSH reject the whole route config. Main-table survivors keep their existing compat/catalog defaults.

## [0.3.1] - 2026-12-16

### Fixed

- An upstream reasoning list containing only `none`/toggle produced an `off`-only `reasoningEfforts`, which DSH rejects ("offers no level beyond off"). Off-only results now declare nothing and keep the existing entry's declaration.

## [0.3.0] - 2026-12-16

### Added

- Upstream reasoning levels and DeepSeek wire compat are parsed into custom-row model entries (`reasoningEfforts`, `compat.thinkingFormat: deepseek` when the gateway reports `reasoning_content`), so new multi-protocol models advertise the same effort levels upstream offers.
- Existing custom rows now sync all managed fields (provider/displayName/api/baseURL/apiKeyEnv/headers/compat), not just `models`.
- Stale custom-row cleanup only runs when every skipped core carries apiGroup data.

## [0.2.0] - 2026-12-16

Hardening after an adversarial audit of the OpenCode Go Muse Ember / DeepSeek 1214 incident.

### Fixed

- A failed live listing no longer falls back to models.dev for routes that have a live plan. models.dev lacks apiGroup data; using it as a replacement could delete the plugin's custom provider rows (Fast / Muse Ember 1.1) as "stale". models.dev is now only field enrichment for live routes and a source for routes with no live plan.
- Live listings marked `status: deprecated` are now filtered; `canonical_id` is preserved in cache identities.
- Routes with no automatic source (e.g. openai-codex) report `skipped` instead of a failure, so retry scheduling and logs reflect real failures only.
- Failed routes now get a scheduled retry (default 10 minutes, exponential to 4 h max) instead of waiting for the next 6 h interval. The dead `turn/end` retry hook was removed.
- Custom provider rows use the provider's human display name (OpenCode Go) instead of its route key.
- Added safe model-reference migration for renames whose `canonical_id` matches an old id: `agent-default-model` and subagent `allowedModels` are updated through configEditor after the new provider row exists.

### Tests

- 142 tests (3 new adversarial cases): live deprecated filtering + canonical id, provider display names, live-failure fallback cannot delete custom rows.

## [0.1.0] - 2026-12-16

First release. Keeps `llm-pi-ai` route model tables in sync with upstream
provider listings and the models.dev catalog.

### Added

- Startup sync (about 2 s after load), interval refresh (default every
  6 hours), credential-change triggered sync, and a best-effort
  turn-end retry. Writes go through `configEditor` and apply on the next
  request without a restart; failed writes roll back atomically.
- Source priority per route: live provider listing, then models.dev
  (exact-name providers replace the table; alias providers only enrich
  fields), then the configured table kept as-is.
- Guardrails: chat-model filtering, empty-listing rejection, sub-40%
  shrink rejection, equal-table write skipping, per-route failure
  isolation, and once-per-streak failure logging.
- New-model admission rules: catalog-known ids, single-protocol routes,
  and hand-declared routes admit inline; multi-protocol catalog routes
  get per-protocol custom provider rows (`model-sync-<provider>-<slug>`)
  that are created, updated, and deleted with the upstream models.
- Credential handling via `ctx.credentials.resolve` only; a named
  `apiKeyEnv` that does not resolve skips the live listing (no fallback
  key). models.dev uses a browser User-Agent; OpenCode listings send
  `x-opencode-session`.
- Workaround for the HMR nested-transaction rejection on first install:
  writes run in a clean context via the HMR service store, with short
  retries and a direct-call fallback.
- Cache file (`cache.json`, mode `0600`) holding the models.dev ETag,
  catalog subset, and per-route summaries; append-only `plugin.log`.
- Configuration: `enabled`, `intervalHours`, `timeoutMs`, `routes`,
  `skipRoutes`, `customRows`, `modelsDev`, `userAgent` (see README).

### Coverage

- 28 of 44 pi-ai providers refresh live by protocol; 5 more
  (`opencode`, `opencode-go`, `openrouter`, `fireworks`,
  `vercel-ai-gateway`) refresh via manual listing endpoints; 11 cannot
  refresh live (OAuth subscriptions, account-filtered sets, templated
  endpoints, non-listable protocols) and refresh from models.dev where
  a mirror exists, else follow DSH releases.
- DeepSeek native routes (`deepseek-official`, `deepseek-account`) are
  untouched.

### Verification

- End-to-end run on DSH 0.3.0-rc.2 (author machine): `opencode-go`
  startup sync refreshed the main table and activated a Fast custom row.
- Unit tests cover listing parsing, merging, and sync policy.

### Known limitations

- Google listings are single-page; models past the first page do not sync.
- Alias models.dev providers enrich existing ids only, never add new ones.
- New ids known only to models.dev (no `api` info) wait for a pi-ai
  release to enter the catalog.
- On the installing boot, the startup sync may wait for the next turn
  end or interval tick (HMR quirk); a restart removes it.
- The `turn/end` retry depends on the host event surface; where it is
  absent, the interval still covers refreshes.

[0.1.0]: https://github.com/songoao25/dsh-model-sync/releases/tag/v0.1.0
