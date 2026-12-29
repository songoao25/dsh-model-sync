# Contributing to @songoao25/dsh-model-sync

Short version: Node >= 22.13, plain ESM, zero runtime dependencies. Edit `src/`, run `npm run build` and `npm test`, and commit `lib/` with your change. Never hand-edit the generated provider table or the vendored update-kit.

## Layout

- `src/index.js` — plugin entry: config sanitizing, sync triggers (startup, interval, credential events, retry), tool registration, host RPC routes (`/_dsh/dsh-model-sync`), update scheduler wiring.
- `src/sync.js` — route enumeration, per-route plans, credential resolution, write-back (including custom rows and the HMR-context workaround), cache handling.
- `src/fetchers.js` — live listing requests/parsers and the models.dev subset fetch.
- `src/merge.js` — merge policy, guardrails, custom-row grouping.
- `src/sanitize.js` — input sanitizers for untrusted listing data.
- `src/provider-table.generated.js` — generated per-provider data. Do not edit by hand; regenerate (below).
- `src/status.js` — pure read-only sync-status and public-config summaries used by the client card.
- `src/version.js` — scoped package identity (`@songoao25/dsh-model-sync`) and profile-install checks.
- `src/update.js` — update controller: route selection (host official bridge vs self-updater fallback), install-owner gate through the vendored kit, official manual mode, scheduler, retries.
- `src/update-kit.js` — vendored copy of `dsh-plugin-update-kit` v0.4.0 (`src/index.js`, commit `b4e42c9`). Do not edit by hand; update from an audited release and see [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md).
- `src/client-bundle.js` — source of the DSH client configuration card; `scripts/build.mjs` wraps it as a lazy `window.__ModuleLoader__` factory with id `@songoao25/dsh-model-sync`.
- `lib/` — build output. Committed on purpose: GitHub installs need no build step. `lib/index.js` + host modules are copies of `src/*.js`; `lib/client.js` is the wrapped client bundle.
- `scripts/build.mjs` — copies host `src/*.js` to `lib/`, wraps `client-bundle.js` into `lib/client.js`, and `node --check`s every output.
- `scripts/verify-npm-publication.mjs` — read-back integrity verification for npm releases (see docs/RELEASE.md).
- `scripts/gen-provider-table.mjs` — regenerates the provider table.
- `scripts/probe-live.mjs` — dev probe for one provider listing.
- `tests/` — `node --test` suites: parsing, merging/policy, status summaries, host RPC/config reads, update routing/gate/scheduler, client card registration.
- `.github/workflows/` — CI, Release Please, npm publish (OIDC), and npm verify; see [docs/RELEASE.md](docs/RELEASE.md).

## Setup

```sh
git clone https://github.com/songoao25/dsh-model-sync
cd dsh-model-sync
npm run build
npm test
```

Requirements: Node `>=22.13.0` (`engines.node`, matching the vendored update-kit). No `npm install` needed for the plugin itself — it has zero runtime dependencies and no devDependencies.

## Build and test

- `npm run build` — copies every host `src/*.js` into `lib/`, wraps `src/client-bundle.js` into `lib/client.js`, and runs `node --check` on each output. Commit the updated `lib/` in the same commit as your `src/` change; a stale `lib/` means GitHub installs run old code. CI fails when `git status --porcelain -- lib` is non-empty after a build.
- `npm test` — runs every `tests/*.test.mjs` with the built-in test runner (184 tests at the time of the update/client work; the original 160 stay intact). Keep parsing, merging, policy, status/diagnostics, update routing, scheduler and client registration changes covered there.
- Client bundle tests load the built `lib/client.js` in a VM and assert the `window.__ModuleLoader__` id, `plugins.bundle.config` registration keyed by the package name, locale dictionaries, and RPC wiring. Rebuild before running them.

## Updating the vendored update-kit

1. Pick an audited `dsh-plugin-update-kit` release (currently v0.4.0, commit `b4e42c9`).
2. Copy its `src/index.js` over `src/update-kit.js`, keeping a one-line vendored-source header.
3. Run `npm run build` and `npm test`; add or adjust controller tests in `tests/update.test.mjs` if the kit's route/gate API changed.
4. Update [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md) and the policy notes in both READMEs if engine selection or install-owner behaviour changed.

## Releasing

Releases are prepared by Release Please from Conventional Commits; publish uses npm Trusted Publishing after a one-time manual bootstrap of the brand-new scoped package. Do not attempt to publish from a working branch or with credentials committed/configured locally. Read [docs/RELEASE.md](docs/RELEASE.md) before merging a release PR.

## Regenerating the provider table

`src/provider-table.generated.js` is generated from the pi-ai catalog data bundled with a DSH installation. Regenerate it (do not edit it) when the pi-ai catalog changes, or when you need to adjust a provider override. Override decisions (manual listing endpoints, live-none sets, models.dev exact/alias mirrors, session-header providers) live at the top of `scripts/gen-provider-table.mjs` — change them there, then regenerate:

With the DSH runtime node (asar-aware), against the installed app:

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/gen-provider-table.mjs
```

Or with a plain Node against an npm-installed pi-ai copy:

```sh
DSH_PI_AI_DATA_DIR=/path/to/node_modules/@earendil-works/pi-ai/dist/providers/data node scripts/gen-provider-table.mjs
```

The script defaults to the standard macOS app path when `DSH_PI_AI_DATA_DIR` is unset. After regenerating, run `npm run build` and `npm test`, and commit the generated file.

## Probing a provider (dev only)

`scripts/probe-live.mjs` fetches one provider listing and prints the parsed cores, to check a new provider before wiring it into the table:

```sh
node scripts/probe-live.mjs opencode-go
node scripts/probe-live.mjs openai --base-url https://api.openai.com/v1 --api openai-responses
```

Credentials come from the process environment (env-var names only) or the local DSH credentials file, and are never printed. Keep it that way: never paste real keys into issues, PRs, logs, or commits. Prefer anonymous probes or env-var-name placeholders when reporting results.

## Ground rules

- **Never commit credentials.** No keys, tokens, cookies, or credential values in code, tests, fixtures, issues, or docs. Env-var names are fine; values are not. See [SECURITY.md](SECURITY.md).
- **Keep writes narrow.** Sync may only write `llm-pi-ai` route entries, its own `model-sync-*` rows, and its own data directory (`cache.json`, `plugin.log`, update state/log/backups/journal/lock). Self-update may only replace files inside the installed package directory and never edits profile YAML/lockfiles. Changes that widen either surface need a design discussion first (see [docs/DESIGN.md](docs/DESIGN.md), [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md)).
- **Do not hand-edit `src/provider-table.generated.js`, `src/update-kit.js`, or `lib/`.** Edit `src/` sources/the generator, rebuild, and commit the generated output.
- **Plain language in docs.** Conclusion first, no jargon piles. The English and Chinese READMEs mirror each other; update both when you change documented behavior. Keep `docs/RELEASE.md` and `docs/UPDATE-KIT.md` precise about what is measured vs inferred.
- **Small, focused PRs.** One behavior change per PR; update tests and docs in the same PR. Note anything you could not verify in the PR description instead of claiming it works. Never fake a publish or an npm read-back.

Bug reports: include the DSH version, the affected route key, and the relevant `plugin.log` / `update-log.jsonl` lines — with credential values removed (env-var names only).

## License

Contributions are licensed under [MITNC-1.0](LICENSE).

<!-- COMMUNITY-REVIEW:START -->
## Review and contributor recognition / 审查与贡献者致谢

Thank you for helping improve this project. Substantive bug reports, reproducible tests, useful questions, design suggestions, documentation and PRs all matter; a code merge is not the only kind of contribution.

We independently review proposals against the project's engineering, security and test requirements. Reading the proposed code and rerunning its original tests alone are insufficient. We seek counterexamples and verify applicable invalid inputs, edge cases, compatibility, failure recovery, security and permissions, and performance independently. We reproduce failures and verify corrections where possible; critical changes receive a second independent review when applicable. Required unverified checks remain blockers. We record the exact revision, checks, observed results and evidence, distinguish pre-existing defects, and never claim perfection. A PR may be merged, revised, or superseded by a separate implementation. If a different implementation is chosen, we will link the relevant work and explain what was adopted and what changed; we do not promise to merge every PR. We preserve actual authorship and applicable notices for incorporated material and recognize useful findings even when the original PR is not merged.

The reviewed public credits and their evidence are in [CONTRIBUTORS.md](CONTRIBUTORS.md). If a credit is missing, inaccurate, or you prefer not to appear, please open an issue. Do not post credentials, private data, or confidential reports to request credit. Opening an issue or PR by itself is not an automatic qualification, and a credit is not a claim of commit authorship.

感谢每一位帮助项目变得更好的朋友。代码、可复现的错误报告、验证、建议、文档与有价值的问题都值得认真对待。所有 PR 都经过独立审查和真实测试；不仅阅读代码或复跑原测试，还要独立构造反例，按适用范围验证异常输入、边界、兼容性、故障恢复、安全与权限和性能，复现失败并证实修复。关键变更在适用时由另一独立审查者复审，未完成必要检查不得合并；旧缺陷另行记录，以具体版本、真实结果和证据链接为准，不声称完美。必要时我们会另行实现更可靠的方案，并说明取舍及实际验证结果。被采纳的代码保留真实作者与许可证署名，未直接合并但有实际价值的建议也可在 [贡献记录](CONTRIBUTORS.md) 获得致谢。如有遗漏、错误或希望移除公开致谢，欢迎通过 Issue 告知；请勿在公开内容中提交隐私或凭据。

<!-- COMMUNITY-REVIEW:END -->
