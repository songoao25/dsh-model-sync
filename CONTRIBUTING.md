# Contributing to dsh-model-sync

Short version: Node >= 20, plain ESM, zero runtime dependencies.
Edit `src/`, run `npm run build` and `npm test`, and commit `lib/` with
your change. Never hand-edit the generated provider table.

## Layout

- `src/index.js` — plugin entry: config sanitizing, triggers (startup,
  interval, credential events, turn-end retry).
- `src/sync.js` — route enumeration, per-route plans, credential
  resolution, write-back (including custom rows and the HMR-context
  workaround), cache handling.
- `src/fetchers.js` — live listing requests/parsers and the models.dev
  subset fetch.
- `src/merge.js` — merge policy, guardrails, custom-row grouping.
- `src/sanitize.js` — input sanitizers for untrusted listing data.
- `src/provider-table.generated.js` — generated per-provider data.
  Do not edit by hand; regenerate (below).
- `lib/` — build output (plain copies of `src/*.js`). Committed on
  purpose: GitHub installs need no build step.
- `scripts/build.mjs` — copies `src/` to `lib/` and syntax-checks.
- `scripts/gen-provider-table.mjs` — regenerates the provider table.
- `scripts/probe-live.mjs` — dev probe for one provider listing.
- `tests/` — `node --test` suites for parsing, merging, and policy.

## Setup

```sh
git clone https://github.com/songoao25/dsh-model-sync
cd dsh-model-sync
npm run build
npm test
```

Requirements: Node `>=20.0.0` (`engines.node`). No `npm install` needed
for the plugin itself — it has zero runtime dependencies.

## Build and test

- `npm run build` — copies every `src/*.js` into `lib/` and runs
  `node --check` on each. Commit the updated `lib/` in the same commit
  as your `src/` change; a stale `lib/` means GitHub installs run old
  code.
- `npm test` — runs the suites under `tests/` with the built-in test
  runner. Keep parsing, merging, and policy changes covered there.

## Regenerating the provider table

`src/provider-table.generated.js` is generated from the pi-ai catalog
data bundled with a DSH installation. Regenerate it (do not edit it)
when the pi-ai catalog changes, or when you need to adjust a provider
override. Override decisions (manual listing endpoints, live-none sets,
models.dev exact/alias mirrors, session-header providers) live at the
top of `scripts/gen-provider-table.mjs` — change them there, then
regenerate:

With the DSH runtime node (asar-aware), against the installed app:

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/gen-provider-table.mjs
```

Or with a plain Node against an npm-installed pi-ai copy:

```sh
DSH_PI_AI_DATA_DIR=/path/to/node_modules/@earendil-works/pi-ai/dist/providers/data node scripts/gen-provider-table.mjs
```

The script defaults to the standard macOS app path when
`DSH_PI_AI_DATA_DIR` is unset. After regenerating, run `npm run build`
and `npm test`, and commit the generated file.

## Probing a provider (dev only)

`scripts/probe-live.mjs` fetches one provider listing and prints the
parsed cores, to check a new provider before wiring it into the table:

```sh
node scripts/probe-live.mjs opencode-go
node scripts/probe-live.mjs openai --base-url https://api.openai.com/v1 --api openai-responses
```

Credentials come from the process environment (env-var names only) or
the local DSH credentials file, and are never printed. Keep it that way:
never paste real keys into issues, PRs, logs, or commits. Prefer
anonymous probes or env-var-name placeholders when reporting results.

## Ground rules

- **Never commit credentials.** No keys, tokens, cookies, or credential
  values in code, tests, fixtures, issues, or docs. Env-var names are
  fine; values are not. See [SECURITY.md](SECURITY.md).
- **Keep writes narrow.** The plugin may only write `llm-pi-ai` route
  entries and its own `model-sync-*` rows. Changes that widen the write
  surface need a design discussion first (see [docs/DESIGN.md](docs/DESIGN.md)).
- **Do not hand-edit `src/provider-table.generated.js` or `lib/`.**
  Edit `src/` sources and the generator overrides, then rebuild.
- **Plain language in docs.** Conclusion first, no jargon piles. The
  English and Chinese READMEs mirror each other; update both when you
  change documented behavior.
- **Small, focused PRs.** One behavior change per PR; update tests and
  docs in the same PR. Note anything you could not verify in the PR
  description instead of claiming it works.

Bug reports: include the DSH version, the affected route key, and the
relevant `plugin.log` lines — with credential values removed (env-var
names only).

## License

Contributions are licensed under [MITNC-1.0](LICENSE).
