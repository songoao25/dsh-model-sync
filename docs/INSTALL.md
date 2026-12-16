# Install dsh-model-sync

Conclusion: add the GitHub URL on the DSH Plugins page and you are done.
`lib/` is committed, so no build step is needed. A local checkout install
is covered at the end for development.

## Requirements

- DSH `>=0.3.0-rc.2 <0.4` (the bundle declares `engines.dsh: ^0.3.0-rc.2`).
- Node `>=20` only matters for developing or rebuilding (see
  [CONTRIBUTING.md](../CONTRIBUTING.md)). The plugin itself is pure ESM
  with zero runtime dependencies and runs on the host Node.
- At least one configured `llm-pi-ai` route. With no routes configured,
  the plugin activates and simply has nothing to sync.

## Install from GitHub (recommended)

1. In DSH, open the **Plugins** page.
2. Add a plugin from the GitHub repository URL:

   ```text
   https://github.com/songoao25/dsh-model-sync
   ```

3. Enable the bundle (row id `model-sync`).

That is all. The plugin syncs about 2 s after load, then on its interval.

## Configure

Defaults ship in the bundle patch (`cordis.patch.yml`). To change them,
either override the `model-sync` row on the Plugins page, or override
the whole row config by id in your profile patch:

```yaml
- insert:
    - id: model-sync
      name: dsh-model-sync
      config:
        enabled: true
        intervalHours: 6
        timeoutMs: 15000
        routes: []
        skipRoutes: []
        customRows: true
        modelsDev: true
        userAgent: dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)
```

Note: a profile override replaces the row config wholesale, not
field-by-field. If you override, write the fields you care about (the
rest fall back to the sanitizer defaults in `src/index.js`).

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Set `false` to switch the plugin off |
| `intervalHours` | `6` | Refresh cadence in hours; `0` = startup sync only |
| `timeoutMs` | `15000` | Per-request timeout (clamped 1000-120000) |
| `routes` | `[]` | Empty = every configured `llm-pi-ai` route |
| `skipRoutes` | `[]` | Route keys to never touch |
| `customRows` | `true` | Separate provider rows for new models on multi-protocol catalog routes |
| `modelsDev` | `true` | Use models.dev as a fallback catalog source |
| `userAgent` | `dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)` | User-Agent for live listing requests |

## What to expect after install

- First sync lands seconds after load (or, on the installing boot only,
  possibly at the next turn end or interval tick — see the HMR note in
  [DESIGN.md](DESIGN.md) section 8; a restart removes the quirk).
- Updated model tables apply on the next request. No restart needed
  for refreshes.
- On multi-protocol routes, new upstream models may appear as new
  `model-sync-*` provider entries in your patch. That is intended; see
  [README.md](../README.md).
- Logs: `~/.dsh/dsh-model-sync/plugin.log`. One line per route change;
  repeat failures log once per streak.

## Uninstall

Remove the bundle on the Plugins page. Two leftovers to know about:

- `~/.dsh/dsh-model-sync/` (cache + log) stays on disk; delete it by hand
  if you want it gone. It contains no keys.
- Custom rows (`model-sync-<provider>-<protocol>`) stay in your profile
  patch and keep working as ordinary provider rows after uninstall.
  Delete those rows by hand for a clean slate.

## Install from a local checkout (development)

If you are hacking on the plugin instead of just using it, install the
checkout directory directly (absolute path, no build needed because
`lib/` is committed):

```text
plugin_manager install_bundle /Users/<you>/code/dsh-model-sync
```

After editing `src/`, rebuild and reinstall:

```sh
cd /path/to/dsh-model-sync
npm run build   # copies src/*.js to lib/ and syntax-checks each file
npm test        # node --test tests/
```

Then reinstall/restart DSH so it picks up the new `lib/`. Full details
in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Troubleshooting

- **Nothing synced, log says inactive** — `configEditor` was not
  available at load. Restart DSH; check `plugin.log`.
- **A route keeps failing** — usually a credential that does not resolve
  under its named `apiKeyEnv`, or a provider with no live listing (see
  the coverage tiers in [README.md](../README.md)). The configured table
  is kept; nothing is lost.
- **New model missing on a multi-protocol route** — it needs a custom
  row. Check for a `model-sync-*` row in your patch, and that
  `customRows` is not `false`. Ids known only to models.dev wait for a
  pi-ai release by design.
- **First install seems idle** — the HMR quirk (DESIGN.md section 8).
  End a turn or restart DSH.

See [SECURITY.md](../SECURITY.md) for how credentials are handled.
