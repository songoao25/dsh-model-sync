# dsh-model-sync — design

> **v0.9 notes (2027-01-01):** adapted to DSH 0.4.0-rc.2. The timer service is now `std:timer`; the card RPC route relies on WebServer's `required` admission (the `connection.requestRejection` helper is gone); the bundled provider table and coverage matrix were regenerated from the installed pi-ai 1.11.0 catalog (44 providers, counts changed, listing plans unchanged). DSH 0.4's `llm.discoverModels` no longer reports a route's api or baseURL, so the old runtime listing-plan derivation was removed: providers missing from the bundled table fall back to the hand-written plan and wait for a table regeneration.
>
> **v0.6 notes (2026-12-16):** trust checks are anchored to half the installed catalog size for catalog routes (gradual-shrink ratchet guard); v0.7 registers a plain-object `model_sync` tool (no host package import) for manual refresh/status, derives missing provider plans at runtime from the live catalog, and prefers runtime directory endpoints over the generated table.
>
> **v0.3 notes (2026-12-16):** live reasoning levels are written as `reasoningEfforts` (plus `thinkingFormat: deepseek` compat when reported); existing custom rows sync all managed fields; stale cleanup requires apiGroup on every skipped core. Integration note: bottom-info-bar recognises derived `opencode-go-*` providers via protocol-suffix inheritance.
>
> **v0.2 superseding notes (2026-12-16):** failure retry now uses 10/20/40/80/160/240-minute backoff (`retryMinutes`); the turn/end hook was removed; models.dev is enrichment-only for routes with a live plan and never drives custom-row cleanup; deprecated live models are filtered; safe canonical-id migration covers `agent-default-model` and subagent `allowedModels`. Details: [AUDIT-2026-12-16.md](AUDIT-2026-12-16.md).

Conclusion first: this plugin keeps the `models` tables of `llm-pi-ai`
routes fresh by polling each route's best upstream source and writing
the merged result back through `configEditor`. Writes apply on the next
request (volatile loader updates, no restart). Anything that cannot be
refreshed safely keeps its configured table. This document records the
policies the code implements in `src/index.js`, `src/sync.js`,
`src/fetchers.js`, and `src/merge.js`.

## 1. Problem and non-goals

- An `llm-pi-ai` route serves exactly the `models` its config declares.
  A hand-written table is a snapshot: new upstream models never appear,
  retired models linger until someone untangles the YAML by hand.
- Built-in catalog routes face the same freeze whenever a profile pins
  an explicit `models` table over the catalog.

Non-goals:

- Not a model browser UI. The Models page already does discovery; this
  plugin automates the write-back the page cannot do on a timer.
- Not a replacement for llm-pi-ai discovery (see section 9).
- The two native DeepSeek routes (`deepseek-official`,
  `deepseek-account`) are out of scope. Their official adapters already
  follow upstream lists (account route) or follow them when running on
  the official endpoint with the built-in catalog (api-key route).

## 2. Data flow

```text
triggers (startup +2s / timer / credentials event / turn-end retry)
  -> syncAll(reason)
       enumerate targets (dictionary entries + provider rows, row wins)
       resolve plan per route (live mode, listing endpoint, cred hints)
       fetch models.dev subset once for all routes that need it (ETag)
       per route, in isolation:
         resolve credential in-host -> GET listing -> parse cores
         pick source: live > models.dev (exact) > keep configured
         guardrail check -> merge -> (write main table if changed)
         -> sync custom rows (insert / update / remove stale)
       save cache (etag + dev subset + per-route summaries)
  -> configEditor editRow/insert/remove (atomic, volatile, rollback on fail)
```

One sync runs at a time (`running` guard). Per-route failures are caught
per route, logged once per failure streak, and never block other routes.

## 3. Triggers (`src/index.js`)

| Trigger | When | Notes |
|---|---|---|
| Startup | 2 s after `apply` | Async and deferred; the boot path never waits on the network, old tables keep serving |
| Interval | every `intervalHours` (default 6) | `0` disables the timer (startup only) |
| Credential change | ~5 s after `credentials/reference-updated` (debounced) | Listener registration is best-effort; on hosts without the event the interval still covers refreshes |
| Turn-end retry | `turn/end`, only when the last success is over 10 min old | Best-effort clean-context retry (section 8); never blocks the turn |

All timers use `unref` where available so the plugin never keeps the
process alive by itself.

## 4. Enumeration: what counts as a route (`sync.js: enumerateTargets`)

Targets come from the live profile configuration via
`configEditor.configuration()`:

- The **dictionary entry** — the `llm-pi-ai` entry (matched by entry name
  `@deepseek-ai/dsh-llm-pi-ai`, falling back to id `llm-pi-ai`). Each
  `providers.<routeKey>` profile there is a route.
- **Provider rows** — entries of `@deepseek-ai/dsh-llm-pi-ai/provider`.
  A row wins over a dictionary entry with the same provider key.
- Rows this plugin owns (id prefix `model-sync-`) are never enumerated
  as independent routes; `syncCustomRows` manages them. Their baseURL
  is a chat endpoint, and its `/models` sibling need not exist.

`routes` / `skipRoutes` config then filters the target list. If neither
the dictionary entry nor any provider row exists, sync logs and stops.

## 5. Per-route plan (`resolvePlan`)

Each route gets a plan: catalog or hand-declared, live mode, listing
endpoint, whether new ids may enter inline, models.dev id/alias flag,
session-header flag, and credential env hints. Decisions:

| Case | Live mode | New ids inline? | models.dev |
|---|---|---|---|
| Catalog route, single listable protocol, fixed base URL | `protocol` | Yes | Exact id replaces if present |
| Catalog route, multi-protocol, in the manual table (5 providers) | `manual` | Only if profile sets `api`, or id is catalog-known | Exact id replaces if present |
| Catalog route, multi-protocol, not manual | `none` | Only catalog-known ids | Exact id replaces if present |
| Catalog route, no models.dev mirror | per above | per above | None |
| Hand-declared route (no catalog entry) with baseURL and a listable `api` | `protocol` | Yes | None |

Details that matter:

- Catalog-ness: the directory entry's `declared` flag wins when present;
  otherwise the generated provider table decides (`src/provider-table.generated.js`).
- No runtime plan derivation on DSH 0.4: `llm.discoverModels` reports ids,
  names, capacities and input modalities only. A route missing from the
  generated table uses the hand-written plan (profile `api` + `baseURL`) and
  logs that coverage arrives with a plugin update; `discoverModels` is still
  used for the catalog id set that gates inline admission.
- A profile-level `api` / `baseURL` overrides the table's listing values.
- `multiProtocol` comes from the catalog: more than one wire protocol
  among the provider's chat models.
- `canAddNew` (inline admission for unknown ids) is true when the
  profile itself sets `api`, or the route is not multi-protocol.
  Hand-declared routes always allow it.
- The provider table is generated from a DSH installation's pi-ai
  catalog data by `scripts/gen-provider-table.mjs`. Manual overrides
  live in that script, never in the generated file.

## 6. Sources and merge rules

Priority per route: live listing > models.dev > keep configured.
Keeping configured is a result, not an error: the route keeps serving
its table and logs the reason once per failure streak.

### 6.1 Live listing

- URL rules mirror llm-pi-ai discovery: `{base}/models` for
  openai-completions and openai-responses,
  `{base}/models?pageSize=1000` for google-generative-ai, and
  `{root}/v1/models?limit=1000` for anthropic-messages (a trailing `/v1`
  on the base is stripped for the listing URL only).
- Responses are bounded (4 MiB), time out per `timeoutMs`, and never
  follow redirects (a redirect could carry the Authorization header to
  another origin).
- Parsing keeps chat models only. Non-chat `type` values (embedding,
  image, speech, audio, video, transcription, moderation, rerank,
  classifier) are dropped; a missing `type` counts as chat. Entries
  whose output modalities exclude text are dropped.
- Fields extracted, mirroring llm-pi-ai's candidate keys and extended
  with display name, capacities, and input modalities:
  `contextWindow`, `maxTokens`, `input`, plus an optional per-model
  `apiGroup` (`api` + `baseURL`) when the listing reports one — the
  hook custom rows hang on.
- When models.dev data for the same route is also present, live cores
  are enriched with catalog fields they lack (real display name,
  capacities, input). Live ids always win; enrichment never adds ids.

### 6.2 models.dev

- Fetched once per sync for exactly the provider ids routes need, with
  the persisted ETag (`If-None-Match`); a 304 reuses the cached subset.
  The subset persisted in `cache.json` is what we keep, not the whole
  ~7 MB catalog. Timeout floor is 30 s (large single JSON document).
- Exact-id providers may replace the table wholesale.
- Alias providers (endpoint verified equal, id different) only enrich
  fields of ids already configured. They never introduce new ids.
- Deprecated and non-chat entries are filtered out.

### 6.3 Merge (`mergeRouteModels`)

- Ids the upstream still lists survive with every existing field
  (`reasoningEfforts`, `compat`, hand-tuned capacities). Upstream core
  fields overwrite only when the source actually reported them; a bare
  id fallback never clobbers a curated display name.
- Ids the upstream no longer lists are dropped (and logged as removed).
- New ids enter inline only when admissible (section 7); otherwise they
  are collected as skipped cores for custom rows.
- On a multi-protocol route, a configured entry the installed catalog
  does not know cannot be served inline either: it moves to the custom
  path instead of staying as a broken entry.
- If the merged entries equal the configured ones, no write happens.

## 7. New-id admission and custom rows

Inline admission (`canAddNew`) when any of these holds:

- the id is known to the installed catalog (`discoverModels` ids),
- the route is single-protocol or hand-declared (`canAddNew`),
- the profile sets a route-level `api`.

Otherwise the model needs a protocol of its own. Skipped cores that
carry a live-reported `apiGroup` are grouped by (`api`, `baseURL`) and
written as separate provider rows:

- Row id: `model-sync-<provider>-<protocol-slug>`, e.g.
  `model-sync-opencode-go-openai`. Slugs: `openai` (openai-completions),
  `anthropic`, `responses`, `google`.
- Row config copies `apiKeyEnv` and `headers` from the source profile
  when present, sets `displayName` to `<name> (<protocol label>)`, and
  carries the group's model cores.
- If the custom route key is already registered by another adapter,
  the row is skipped (with a log line) instead of colliding.
- Lifecycle: insert when new, edit when the group's models change,
  remove when the group disappears upstream. Manual deletion is
  rebuilt on the next sync. Race loss on insert falls back to editing
  the row that appeared.

New ids known only from models.dev carry no `api` information, so they
cannot form custom rows either. They are skipped until a pi-ai release
puts them in the built-in catalog. This is deliberate: guessing a wire
protocol would produce routes that fail at request time.

`customRows: false` disables row creation/removal entirely; skipped ids
are then simply logged.

## 8. Write-back and the HMR nesting quirk

Writes go through `configEditor`: `editRow` for the main table and row
config, `insert` for new custom rows, `remove` for stale ones. The
editor serializes with the profile file lock, writes atomically, and
rolls the file back if the loader reconcile fails. Because `providers`
is volatile in llm-pi-ai, the change applies on the next request
without a restart.

The quirk: config writes run inside an HMR transaction. When a plugin
was applied inside a transaction (the install/recomposition path), its
timers inherit that transaction's AsyncLocalStorage context, and every
write from them rejects with `HMR transactions cannot be nested` —
forever, until restart. The fix in `sync.js`:

- `runOutsideTransaction(fn)` runs the write inside the HMR service's
  own store with a `false` context (`als.run(false, fn)`), which the
  nesting check consults — so the exclusive queue engages normally.
- Short retries (0 ms, 1 s, 3 s) cover a genuinely busy outer
  transaction (a Models-page save in flight).
- If the HMR service or its store cannot be found, the write is called
  directly (fallback).

Consequence to document, not hide: on the very first install, the
startup sync of that boot can still miss its window and land on the
next turn-end retry or interval tick. After a restart, `apply` runs
outside any transaction and none of this applies.

## 9. Why not reuse llm-pi-ai `discoverModels`

Because for catalog routes it does no network I/O at all: a `provider`
request that hits the built-in catalog returns the catalog contents
verbatim, with no force/fetch option. That is exactly the frozen table
this plugin exists to refresh. Forcing a live answer would require
omitting `provider` (losing stored headers) or reimplementing discovery
anyway. So the plugin does its own bounded listing fetch — mirroring
llm-pi-ai's URL rules and field candidates so behavior stays familiar —
and uses `discoverModels` only where it is strong: the zero-network
catalog id set, which decides inline admission on multi-protocol routes.

## 10. Credentials

- The only key path is `ctx.credentials.resolve(name)`, called inside
  the host process. Plaintext keys are never written to config, logs,
  or `cache.json`.
- Named `apiKeyEnv`: resolve exactly that name. If it does not resolve,
  skip the live listing for that route — never fall back to another
  ambient key. Same policy as llm-pi-ai's request path.
- Unnamed: try, in order, env-var-looking names from the directory
  entry's `nativeAuth` (up to 6) merged with the provider table's
  `envHints`, then the process environment under those names.
- Headers per protocol: `Authorization: Bearer` (openai-*), `x-api-key`
  + `anthropic-version: 2023-06-01` (anthropic), `x-goog-api-key`
  (google). Route `headers` from the profile are passed through first.
- models.dev uses a browser User-Agent header; script-like agents get
  HTTP 403 from its Cloudflare layer (measured 2026-12-16 with
  python/curl defaults). Vendor listings use the configured `userAgent`.
- Routes flagged in the provider table (opencode, opencode-go) also send
  `x-opencode-session: dsh-model-sync-listing`.

Listing input is untrusted: every record passes the sanitizers in
`src/sanitize.js` (id shape, name length, capacity clamps, modality
normalization) before it can reach a route config.

## 11. Guardrails

- Empty upstream (0 models): never trusted, route keeps its table.
- Shrink guardrail: below 4 configured entries everything passes;
  otherwise upstream must be at least 40% of the configured count
  (`ceil(existing * 0.4)`). Below that, the listing is treated as
  partial and rejected.
- Chat-only filter on both sources (section 6).
- Equal tables skip the write entirely (no patch churn).
- Per-route isolation: failures keep the old table; other routes still
  sync. Failure logging is once per streak (a `failStreak` set), with a
  single recovery line when the route succeeds again.

## 12. Coverage tiers (44 pi-ai providers)

| Tier | Count | Meaning |
|---|---|---|
| Protocol live | 28 | Single listable protocol + fixed base URL; poll `GET /models` |
| Manual live | 5 | `opencode`, `opencode-go`, `openrouter`, `fireworks`, `vercel-ai-gateway` — provider-level OpenAI-style listing endpoints pinned in the generator |
| No live listing | 11 | Everything else; models.dev mirror where one exists, else follow DSH releases only |

The 11 include pure-OAuth subscriptions (`openai-codex`,
`google-ai-ultra` — no apiKey path at all), account-filtered sets
(`github-copilot` — the available set depends on the account),
deployment-templated endpoints (Azure, Cloudflare — the base URL itself
contains account/deployment slots), and non-listable protocols
(Bedrock conversation stream, Vertex, Mistral conversations, Radius,
TypeSafe). Of these, those with an exact models.dev mirror (Bedrock,
Azure, Cloudflare, Vertex, Mistral) still refresh from the catalog;
the rest only move when DSH ships a new pi-ai catalog.

models.dev mirroring, per the generated table: exact-id providers
replace wholesale; five aliases (`together` -> `togetherai`,
`fireworks` -> `fireworks-ai`, `vercel-ai-gateway` -> `vercel`,
`kimi-coding` -> `kimi-code-plan-global`, `qwen-token-plan` ->
`alibaba-token-plan`) enrich only.

## 13. Failure modes

| Failure | Behavior |
|---|---|
| Listing network error / timeout / non-2xx | Falls through to models.dev, else keeps configured table |
| Empty or malformed listing | Same as above |
| Listing far smaller than configured (<40%) | Rejected as partial; old table kept |
| Named credential does not resolve | Live listing skipped; models.dev may still refresh |
| models.dev fetch fails | Live source may still refresh; cached subset reused on 304 |
| `configEditor` unavailable at load | Plugin logs once and stays inactive |
| Write rejected (HMR busy) | Retried in a clean context with short backoff; ultimately the route keeps its old table and the failure is logged |
| Write rejected (entry overridden/inactive) | Route sync fails, old table kept, logged once per streak |
| Custom row id already registered elsewhere | Skipped with a log line; main table unaffected |
| Cache read/write fails | Best-effort: sync continues, cache simply refreshes next round |
| Overlapping sync | Second trigger returns `skipped: in-progress` |

## 14. Runtime files

- `~/.dsh/dsh-model-sync/cache.json` (`0600`, dir `0700`,
  `$DSH_HOME/dsh-model-sync/` when `DSH_HOME` is set): models.dev ETag,
  fetched catalog subset, per-route summaries, last results. No keys.
- `~/.dsh/dsh-model-sync/plugin.log` (`0600`): append-only mirror of the
  console log lines.

## 15. Configuration

See the table in `README.md` (and `cordis.patch.yml` comments).
`sanitizeConfig` clamps ranges (`intervalHours` 0-168, `timeoutMs`
1000-120000, `userAgent` trimmed to 200 chars) so a bad patch cannot
produce absurd timers or headers.

## 16. Known limitations

- **Google listing is single-page.** The request asks for
  `pageSize=1000` and does not paginate; models past the first page do
  not sync. (Mirrors llm-pi-ai discovery.)
- **Alias providers enrich only.** Exact-id replacement is reserved for
  verified mirrors; an alias can never grow a table.
- **OAuth/subscription routes follow DSH releases.** `openai-codex`,
  `google-ai-ultra`, and account-filtered catalogs have no public
  listing to poll.
- **`turn/end` event surface is unverified on some hosts.** Registration
  is wrapped in try/catch; where the event does not exist, the turn-end
  retry simply never fires and the interval covers refreshes.
- **First-install HMR window.** Section 8: the boot-time startup sync
  of the installing boot may wait for a turn end or interval tick.
- **Per-model `api` support upstream would simplify custom rows.** If
  llm-pi-ai ever accepts per-model `api` in `models` entries, most of
  section 7 becomes unnecessary.

## 17. Verification status

- End-to-end on the author's machine (DSH 0.4.0-rc.2, desktop profile):
  the bundle activates with `engines.dsh: ^0.4.0-rc.2`; the startup sync
  refreshed `opencode-go` from live listing + models.dev (29 models, +2
  added, 3 new ids placed in custom rows); the `model_sync` tool returned a
  status summary; the card RPC route answers 401 without an authenticated
  session (WebServer admission).
- DSH 0.4 migration applied: inject `std:timer`, drop the removed
  `connection.requestRejection` path in favor of the route's `auth: 'required'`
  policy, regenerate the provider table from the installed pi-ai 1.11.0
  catalog (44 providers; only chat counts changed), and remove the now-dead
  runtime listing-plan derivation (0.4 discovery no longer exposes the
  protocol or base URL of a catalog model).
- Unit tests cover listing parsing, merging, and policy decisions
  (`tests/`; 186 tests).
- Coverage tiers and the manual listing table were inventoried against
  the installed pi-ai catalog on 2026-12-16 and its counts refreshed for
  pi-ai 1.11.0 on 2027-01-01.
- Not inspected in this run: the client card's actual rendering inside the
  DSH GUI (the 0.4 slot contract and the card bundle were checked statically;
  card RPC requires a signed-in session).

## 18. Roadmap

- Publish to npm (bundle install by name) once the GitHub flow has
  soaked.
- Simplify custom rows if/when upstream `models` entries gain per-model
  `api` support.
- A manual refresh action (command or Models-page affordance) so users
  do not have to wait for a trigger.
- Pagination for Google listings if any route outgrows one page.
