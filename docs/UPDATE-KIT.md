# Updates: engine selection, install-owner gate and state

This plugin vendors `dsh-plugin-update-kit` v0.4.0 (commit `b4e42c9`, `src/index.js`) as `src/update-kit.js` and `lib/update-kit.js`. Do not edit the vendored file by hand; update it from an audited update-kit release and rebuild. The plugin-specific controller lives in `src/update.js`.

## Which engine runs

The scheduler chooses by install ownership on every cycle:

| Install | Route from `resolveDshUpdateRoute` | Automatic engine |
|---|---|---|
| Registry install, host can manage it (DSH 0.2.2-rc.1+) | `host` + strategy `registry` | `autoUpdateThroughDshHost` → DSH `listVersions` + `updateBundle`; profile/lockfile/compatibility/restore owned by DSH |
| Registry install, host cannot manage it / old DSH without update API | `self` reason `host-update-api-unavailable` | Self-updater fallback inside `update-kit`, gated by install ownership |
| GitHub branch (`github:…`) or other host-unmanaged spec | `self` (`host-cannot-update` etc.) | Self-updater runs, but the install-owner gate skips pinned specs; usually reports `managed-by-package-manager` |
| Full-commit Git install managed by the host | `host` + strategy `git` | No automatic version listing (`git-version-listing-unsupported`); update via the DSH Plugins page/plugin index or package manager |
| `link:` / `file:` / official bundle | `none` | No automatic replacement |

Transient host-inventory failures (`host-inventory-failed`, `bundle-not-listed`, probe timeout/failure) are treated as **defer and retry**, not as a reason to self-write: guessing wrong on a registry install would recreate the drift bug below. The host probe has a 3 s timeout; resolved routes are cached briefly.

### Update source and automatic mode

- `updateSource` stored in `update-state.json`: `self` (default) means the plugin schedules automatic updates using the engine above; `official` means official-manual only. `official` can only be selected when the host manages the current install; selecting it stops the scheduler's automatic check/install. Switching back to `self` reschedules a check shortly.
- `autoUpdate`: `true` runs scheduled checks **and** installs; `false` makes the scheduled check report a newer version only, leaving installation to the card's **Install update** button (or DSH page).
- Checks and installs are separate. **Check for updates** never installs; **Install update** asks for confirmation and reports the host/self result.
- In-flight source switch: the self-updater re-checks the stored source after downloading and before writing (`autoInstallAllowed`), so switching to official mode stops a slow self-update before it writes. A host `updateBundle` already handed to DSH cannot be recalled by the plugin.
- An in-flight official self-update is also stopped by the install-owner gate inside `update-kit`.

## Install-owner gate (vendored v0.4.0)

Before writing any package file, the self-updater resolves who owns the installed version from the manifest that declares `@songoao25/dsh-model-sync` (walks up from the package directory; handles flat `node_modules` and pnpm's nested `.pnpm` layout).

- `pinned-source` — `git+`, `git:`, `github:`, `gitlab:`, `bitbucket:`, `file:`, `link:`, `portal:`, `workspace:`, `catalog:`, `http://`, `https://`, `npm:`.
- `pinned-version` — exact semver, including `v` prefix, prerelease suffix or build metadata.
- `pinned-tag` — a bare dist-tag other than `latest` (`beta`, `next`, `canary`, …).
- Everything else (ranges, `latest`) is owner `self`; no declaring manifest, an unrelated package, or an unreadable manifest is `unknown` and keeps legacy self-update behaviour.

For `package-manager`-owned installs, automatic and manual installs (including `force`) return `skipped: 'managed-by-package-manager'` and write a `skipped` entry to `update-log.jsonl` **before downloading the tarball**. The check-only mode still reports the newer version. `getState()` exposes `installOwner: { owner, reason, spec, selfUpdateAllowed }`; the client card shows why self-update is blocked. `installOwner` is also an explicit update-kit option override for integrators who have taken responsibility for the install; model-sync does not set it.

## Why registry installs default to DSH's updateBundle

Measured on 2026-12-26 in an isolated DSH profile: an npm registry install pinned `dsh-bottom-info-bar` at `1.46.0`; in-place self-update wrote `1.47.0` into `node_modules` while profile `package.json` and `pnpm-lock.yaml` stayed at `1.46.0`. Running `dsh plugin --profile web add dsh-gitgit@0.2.3` triggered pnpm and silently restored the plugin files to `1.46.0`, while `update-state.json`/`update-log.jsonl` still said `1.47.0`. GitHub branch/Git specs are exposed to the same package-manager reconciliation (the registry pin was measured directly; verify a branch install on its target profile before relying on self-update there). Self-update is therefore only a fallback for installs DSH cannot manage, and its install-owner gate refuses pinned specs.

## Scheduling and retries

- First check: about 30 s after `apply`, plus 0–5 s jitter (`DSH_MODEL_SYNC_UPDATE_DELAY_MS`).
- Interval: 6 h plus 0–5 min jitter (`DSH_MODEL_SYNC_UPDATE_INTERVAL_MS`; `0` disables periodic rechecks after the startup check).
- Failed checks (network error / host listing refused / transient deferral / busy lock) retry after 15 minutes, capped at the interval. A failed update with a known latest version waits for the next interval (matching update-kit's scheduler); `update-log.jsonl` and the card show the error.
- Timers are `unref()`'d and owned via `ctx.effect`; disposal clears them. Automatic scheduling is disabled when the plugin is loaded from a checkout outside `$DSH_HOME/profiles/` (development), when `DSH_MODEL_SYNC_SELF_UPDATE=off`, or when the config is disabled.
- The scheduler always re-arms after a skipped/failed cycle. There is no permanent "settings page visited" latch; instead an in-flight self-update checks the source again before writing.

## State, backups and crash recovery

All update files live in the same per-profile data directory as `cache.json`/`plugin.log` (`~/.dsh/dsh-model-sync` for desktop, `~/.dsh/dsh-model-sync-<profile>` otherwise):

- `update-state.json` — autoUpdate, updateSource, pendingVersion, holdVersion, updatedAt, lastError, lastCheckAt.
- `update-log.jsonl` — audit events (`updated`, `skipped`, `check-failed`, `update-failed`, `busy`, `rolled-back`, `recovered`).
- `update-backup/<version>/` — previous package files for rollback; `update-journal.json` records an in-progress apply; `update.lock` serializes installers/recovery across processes.
- `loadState()` acquires `update.lock` before crash recovery: if another process holds a live lock, recovery is deferred without touching package files, backups or the journal; stale/dead locks or an unlocked state recover normally.
- `saveState()` merges read-modify-write: it writes only fields changed locally since the last load/save, so an unrelated field changed by another instance is preserved. This is not a cross-process write lock; truly simultaneous read-modify-write races can still lose one update.
- The client card does not expose local rollback; `update-kit` rollback remains available to code/tests. For host-managed installs, recovery/rollback belongs to DSH.

## Unverified

- Real DSH `updateBundle` against this scoped bundle and real npm tarball were not executed in this workspace; routing/gating are unit-tested with stub host managers and stub registries.
- Visual rendering of the client card inside a live DSH desktop/Go session was not run; its registration, slot key, locale dictionary and RPC wiring are unit-tested.
- Registry installs with range specs on a *new* host where the host probe transiently fails are covered by unit tests for the defer decision; no live fault injection against DSH was run.
- `update-kit`'s state merge is best-effort sequential; it is not a distributed transaction system.
