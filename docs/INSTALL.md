# Install @songoao25/dsh-model-sync

Conclusion: add `@songoao25/dsh-model-sync` from npm (once published) or the GitHub URL on the DSH Plugins page, enable the bundle, and open its bundle page to see the sync/update card. `lib/` is committed, so GitHub installs need no build step. Migration from the old unscoped name and local development installs are covered below.

## Requirements

- DSH `>=0.4.0-rc.2 <0.5` (the bundle declares `engines.dsh: ^0.4.0-rc.2`). DSH 0.3.x is not supported by this release.
- Node `>=22.13.0` (same floor as the vendored update-kit).
- At least one configured `llm-pi-ai` route. With no routes configured, the plugin activates and simply has nothing to sync.

## Install from npm (recommended once published)

```sh
dsh plugin --profile desktop add @songoao25/dsh-model-sync@latest
```

Replace `desktop` with your profile name. Then open the DSH Plugins page and enable the bundle row `model-sync`. The update card becomes available on the bundle's configuration page.

**First-publish note:** `@songoao25/dsh-model-sync` is a new scoped package. Until its first publish (a maintainer-only bootstrap; OIDC cannot create a new package; see [RELEASE.md](RELEASE.md)), `npm view @songoao25/dsh-model-sync` returns 404. Use the GitHub install below until then. Do **not** install the other maintainer's `dsh-model-sync@0.1.6` by mistake.

## Install from GitHub

1. In DSH, open the **Plugins** page.
2. Add a plugin from the GitHub repository URL:

   ```text
   https://github.com/songoao25/dsh-model-sync
   ```

3. Enable the bundle (row id `model-sync`).

`lib/` is committed so no build step is needed. The plugin syncs about 2 s after load, then on its interval.

## Migration from the old unscoped install

- npm `dsh-model-sync@0.1.6` is another maintainer's package, not this one. This project publishes only as `@songoao25/dsh-model-sync`.
- A previous install from this repository used the unscoped package name `dsh-model-sync`. Remove that old bundle on the Plugins page first, then add `@songoao25/dsh-model-sync` (npm or GitHub URL). Do not keep both installed: they would both claim the `model-sync` row and conflict.
- Stable across the rename: tool name `model_sync`; plugin row id `model-sync`; custom provider row ids `model-sync-*`; cache/log directory `~/.dsh/dsh-model-sync` (`~/.dsh/dsh-model-sync-<profile>` for non-desktop); on-disk data formats. A profile patch override keyed by row id `model-sync` keeps applying; re-check any line that hard-coded the old package name.
- After adding the scoped bundle, open the plugin page once to confirm the card's sync status and update source. The plugin does not touch your existing model tables on install beyond normal sync behaviour.

## Configure

Sync defaults ship in the bundle patch (`cordis.patch.yml`). To change them, either override the `model-sync` row on the Plugins page, or override the whole row config by id in your profile patch:

```yaml
- insert:
    - id: model-sync
      name: '@songoao25/dsh-model-sync'
      config:
        enabled: true
        intervalHours: 6
        timeoutMs: 15000
        retryMinutes: 10
        routes: []
        skipRoutes: []
        customRows: true
        modelsDev: true
        userAgent: dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)
```

Note: a profile override replaces the row config wholesale, not field-by-field. Write the fields you care about; the rest fall back to sanitizer defaults in `src/index.js`. The client card only displays these values read-only; it never edits profile YAML.

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Set `false` to switch the plugin off |
| `intervalHours` | `6` | Refresh cadence in hours; `0` = startup sync only |
| `timeoutMs` | `15000` | Per-request timeout (clamped 1000-120000) |
| `retryMinutes` | `10` | First retry delay after failed routes (exponential backoff; 0 = off) |
| `routes` | `[]` | Empty = every configured `llm-pi-ai` route |
| `skipRoutes` | `[]` | Route keys to never touch |
| `customRows` | `true` | Separate provider rows for new models on multi-protocol catalog routes |
| `modelsDev` | `true` | Use models.dev as a fallback catalog source |
| `userAgent` | `dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)` | User-Agent for live listing requests |

Update preferences live in `<dataDir>/update-state.json`, not YAML:

- **Update source** — `self` (default; automatic: host-managed registry installs use DSH's official `updateBundle`, host-unmanaged installs use the self-updater fallback) or `official` (official manual only; only offered when the host manages the install).
- **Automatic mode** — on: scheduled check + install; off: scheduled checks only, install manually from the card (or DSH page).

Update tuning environment variables: `DSH_MODEL_SYNC_UPDATE_DELAY_MS` (first check delay; default 30 s + 0–5 s jitter), `DSH_MODEL_SYNC_UPDATE_INTERVAL_MS` (default 6 h + 0–5 min jitter; `0` = startup check only), `DSH_MODEL_SYNC_SELF_UPDATE=off` (disable the update controller; sync itself is unaffected). See [UPDATE-KIT.md](UPDATE-KIT.md).

## What to expect after install

- First sync lands seconds after load (or, on the installing boot only, possibly at the next turn end or interval tick — see the HMR note in [DESIGN.md](DESIGN.md) section 8; a restart removes the quirk).
- Updated model tables apply on the next request. No restart needed for refreshes.
- On multi-protocol routes, new upstream models may appear as new `model-sync-*` provider entries in your patch. That is intended; see [README.md](../README.md).
- Logs: `~/.dsh/dsh-model-sync/plugin.log`; update audit: `update-log.jsonl` in the same directory.

## Reading the plugin card

Open the bundle's configuration page in DSH Plugins. The card has two sections:

1. **Sync status** — `Last sync`, route counts (ok/skipped/failed), up to five failed routes with reasons, a **Refresh now** button (same sync as `model_sync` action=refresh), and a read-only list of active YAML parameters. If a sync is already running, Refresh reports that instead of starting a second one.
2. **Version & updates** — running/disk/latest version, update source (`Auto update` / `Official manual only`), automatic vs check-only mode, **Check for updates**, and **Install update** when a newer version is known and not blocked by the install-owner gate. Restart hints and update failures appear here.

The card reads everything over the authenticated host route `/_dsh/dsh-model-sync` (`getState`, `refreshSync`, `checkUpdate`, `installUpdate`, `setUpdateSource`, `setUpdateAuto`). Parameters remain edited only on the Plugins page / profile YAML.

## Uninstall

Remove the bundle on the Plugins page. Two leftovers to know about:

- `~/.dsh/dsh-model-sync/` (cache, log, update state/log/backups) stays on disk; delete it by hand if you want it gone. It contains no API keys. Update backups hold only the plugin's own previous package files.
- Custom rows (`model-sync-<provider>-<protocol>`) stay in your profile patch and keep working as ordinary provider rows after uninstall. Delete those rows by hand for a clean slate.

## Install from a local checkout (development)

If you are hacking on the plugin instead of just using it, install the checkout directory directly (absolute path, no build needed because `lib/` is committed):

```text
plugin_manager install_bundle /Users/<you>/code/dsh-model-sync
```

After editing `src/`, rebuild and reinstall:

```sh
cd /path/to/dsh-model-sync
npm run build   # copies src/*.js to lib/, wraps client-bundle.js, syntax-checks
npm test        # node --test
```

Then reinstall/restart DSH so it picks up the new `lib/`. Self-update and automatic scheduling are disabled when the package is loaded from a checkout outside `$DSH_HOME/profiles/` — the card shows updates as disabled. Full details in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Troubleshooting

- **Nothing synced, log says inactive** — `configEditor` was not available at load. Restart DSH; check `plugin.log`.
- **A route keeps failing** — usually a credential that does not resolve under its named `apiKeyEnv`, or a provider with no live listing (see the coverage tiers in [README.md](../README.md)). The configured table is kept; nothing is lost.
- **New model missing on a multi-protocol route** — it needs a custom row. Check for a `model-sync-*` row in your patch, and that `customRows` is not `false`. Ids known only to models.dev wait for a pi-ai release by design.
- **First install seems idle** — the HMR quirk (DESIGN.md section 8). End a turn or restart DSH.
- **Card says host endpoint unavailable (404)** — the installed DSH is older than the endpoints this version expects. Update DSH, or use the Plugins page and `model_sync` tool meanwhile.
- **Update skipped: install source pinned by package manager** — the profile spec uses `github:`, `git+`, `link:`, an exact version, or a dist-tag. Update through the package manager or the DSH Plugins page. This is the install-owner gate, not a network failure.
- **Update failed while using automatic fallback** — inspect `update-log.jsonl`; the card shows the normalized reason. If the message mentions dependencies changed or incompatibility, reinstall from npm/GitHub instead.

See [SECURITY.md](../SECURITY.md) for how credentials are handled.
