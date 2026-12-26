# Security policy

Conclusion: this plugin never stores your API keys. Keys are resolved
inside the host process at request time and are never written to your
config, logs, or cache file. If that contract ever stops holding, treat
it as a security bug and report it (below).

## What the plugin promises

- **Keys stay in the host.** Credentials are obtained only through
  `ctx.credentials.resolve(apiKeyEnv)` (or, for unnamed routes, the
  catalog env names) inside the DSH process. Plaintext keys never land
  in `cordis.patch.yml`, `plugin.log`, or `cache.json`.
- **No silent key substitution.** If a route names `apiKeyEnv` and it
  does not resolve, the live listing for that route is skipped. The
  plugin never falls back to an unrelated ambient key — the same policy
  as llm-pi-ai itself.
- **Narrow write surface.** Write-back is limited to (a) `models` tables
  of `llm-pi-ai` routes and provider rows the plugin enumerates, and
  (b) custom rows it owns (id prefix `model-sync-`). Nothing else in
  your patch is edited.
- **Untrusted input is sanitized.** Listing responses are treated as
  hostile input: ids, names, capacities, and modalities all pass
  `src/sanitize.js` before they can reach a config. Responses are
  size-bounded, timed out, and redirects are refused (a redirect could
  carry an Authorization header to another origin).
- **Cache and update-data hygiene.** `~/.dsh/dsh-model-sync/cache.json`,
  `plugin.log`, `update-state.json` and `update-log.jsonl` are written in a
  `0700` directory (`cache.json` and `plugin.log` with mode `0600`); update
  backups contain only this plugin's previous package files. They hold a
  catalog subset, per-route summaries, update preferences and error
  summaries — no keys, by design.
- **Updates do not widen the write surface.** The vendored update-kit
  replaces only files inside the installed `@songoao25/dsh-model-sync`
  package directory, after integrity/identity/path checks and an
  install-owner gate; host-managed registry installs go through DSH's
  official `updateBundle` instead. It never edits your profile patch or
  `pnpm-lock.yaml` itself. See [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md).
- **Release credentials.** Publish uses npm Trusted Publishing (OIDC) and
  no long-lived npm token in the normal path; the first publish of the new
  scoped package must be performed manually by an owner and is never
  simulated. No tokens belong in the repo or issue reports; see
  [docs/RELEASE.md](docs/RELEASE.md).

## What it does not promise

- It cannot protect keys already exposed elsewhere (shell history,
  screenshots, other tools). Rotate anything you may have leaked.
- Provider listing endpoints receive your key as their normal auth
  header, over HTTPS. Providers see normal listing traffic from your
  IP; that is inherent to polling their APIs.
- This is a small single-maintainer project. Fixes ship as releases;
  there is no SLA.

## Reporting a vulnerability

Please report privately, not in a public issue (the scoped npm name does not
change the repository URL below):

1. Go to the repository: <https://github.com/songoao25/dsh-model-sync>
2. Open the **Security** tab and choose **Report a vulnerability**
   (GitHub private vulnerability reporting).
3. Include: what is affected, how to reproduce, impact, and any
   suggested fix. Redact credential values — env-var names only.

If private reporting is unavailable in the fork you are looking at,
open a public issue that says only that a security report is ready to
share privately, without details, and the maintainer will arrange a
channel.

Please do not publish proof-of-concept exploits or leaked credentials
before a fix is available. Coordinated disclosure is appreciated.

## Supported versions

Security fixes land on the latest published `0.x` line. Older lines do not get
backports unless the maintainer says otherwise.
