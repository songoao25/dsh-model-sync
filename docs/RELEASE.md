# Release and npm publishing

## Current state and the first-publish blocker

- Package identity in `package.json`: `@songoao25/dsh-model-sync`. The repository is still `songoao25/dsh-model-sync`.
- **Blocking fact:** at the time of writing `npm view @songoao25/dsh-model-sync` returns **404**. The unscoped `dsh-model-sync@0.1.6` on npm belongs to another maintainer and is not this package.
- npm Trusted Publishing (OIDC) can only publish to a package that **already exists** on npm and has a Trusted Publisher configured. OIDC cannot create a brand-new scoped package, and npm has no Trusted Publisher settings page for a package that does not exist yet.
- Therefore the very first version requires **one manual publish by an `@songoao25` account owner** from a trusted machine, followed by a one-time Trusted Publisher configuration on npmjs.com. This has **not** been done here; no npm credentials were created or used and no publish was attempted. The publish workflow fails early with the same instructions when the package is missing; it never fakes success.

## Workflows

- `ci.yml` — on push/PR: `npm run build`, verify `lib/` is committed in sync with `src/` (`git status --porcelain -- lib` empty), `npm test`, syntax-check scripts.
- `release-please.yml` — Release Please (`googleapis/release-please-action@v5`) on push to `main`. Opens/updates a release PR from Conventional Commits and creates the `vX.Y.Z` tag when merged. `release-please-config.json` sets `bump-minor-pre-major: true` (0.x breaking changes bump the minor) and `last-release-sha: 6508a45…` (the v0.7.1 baseline, since this repo has no existing tags); `.release-please-manifest.json` starts at `0.7.1`.
  - Optional secret `RELEASE_PLEASE_TOKEN` (PAT) is recommended so the release commit/tag created by Release Please can trigger `publish-npm.yml`. Without it the built-in `GITHUB_TOKEN` can still open the release PR, but the tag may not trigger downstream workflows; use the manual publish workflow dispatch fallback.
- `publish-npm.yml` — triggered by `v*.*.*` tags and `workflow_dispatch` (`verify_only` optional). Uses `permissions: id-token: write`, Node 24 and npm's OIDC exchange; checks tag==package version and OIDC environment; skips idempotently if the version already exists; otherwise checks that the package exists and runs `npm publish --access public` (`prepublishOnly` runs the build). It never waits for npm's async validation.
  - First-publish preflight: when `npm view <package>` fails (package absent), it exits with the manual bootstrap instructions rather than failing obscurely in npm auth.
- `verify-npm-release.yml` — runs after a successful publish, on a 6-hour schedule, or by `workflow_dispatch` (optional `version`). Calls `scripts/verify-npm-publication.mjs` to read back version metadata, verify the tarball sha512 integrity, and confirm `latest` is not behind; optional `secrets.NPM_TOKEN` enables lifecycle status and `latest` repair, but the pass condition works anonymously. Default grace 45 min; scheduled runs read once.

## First publish — exact sequence

1. Merge the change (Conventional Commit `feat!:` with `BREAKING CHANGE:` for the package rename; README/docs explain migration). Let Release Please open and merge its release PR, producing tag `vX.Y.Z` (expected next minor, e.g. `0.8.0`, because of `bump-minor-pre-major`). The tag-triggered `Publish NPM package` run will stop at the first-publish preflight with the instructions below — that is expected, not a release failure to hide.
2. On a trusted machine, logged in to npm as an owner of the `@songoao25` scope, check out the release tag and publish once:

   ```sh
   git fetch --tags
   git checkout vX.Y.Z
   npm whoami                     # must be the @songoao25 owner
   npm pack --dry-run             # inspect files; prepublishOnly runs the build
   npm publish --access public    # interactive web login + 2FA, or a short-lived granular token
   ```

   Use npm web login with 2FA or a short-lived granular token created in the npm account UI. Do **not** commit a token or `.npmrc`, and do not store a long-lived token in the repository. The first publish is the only step OIDC cannot perform.
3. On npmjs.com open `@songoao25/dsh-model-sync` → **Settings** → **Trusted Publisher** → **GitHub Actions**:
   - Organization or user: `songoao25`
   - Repository: `dsh-model-sync`
   - Workflow filename: `publish-npm.yml` (must include `.yml`)
   - Environment name: leave blank
   - Allowed actions: allow **npm publish** (not only stage publish)
4. Re-run the failed tag workflow (or dispatch `Publish NPM package`; it is idempotent: if `@songoao25/dsh-model-sync@X.Y.Z` already exists it exits 0 without republishing). Future tags publish through OIDC with no long-lived npm token.
5. Confirm with `Verify npm release` (`workflow_dispatch`, version `X.Y.Z`) or locally:

   ```sh
   npm view @songoao25/dsh-model-sync@X.Y.Z version dist.integrity dist.tarball
   npm view @songoao25/dsh-model-sync dist-tags.latest
   ```

   Optionally install into an isolated `DSH_HOME`/profile (never a live profile during development) to exercise the card and update path.

## What was verified vs not

- Verified locally: package/workflow files exist and parse as text; `scripts/verify-npm-publication.mjs` passes `node --check`; the verification script run with `NPM_VERIFY_WAIT_MS=0 NPM_VERIFY_GRACE_MS=0` against the public registry reports the package-missing state and the bootstrap instructions (exit 1), matching the known 404.
- Not verified: GitHub Actions execution of any workflow (no push/PR/actions run in this workspace), Release Please output for a repository with no existing tags, the actual first manual publish, Trusted Publisher configuration, or a real OIDC publish. Do not claim a release happened until npm read-back passes.
- No npm credentials/tokens were created, modified, or read. `NPM_TOKEN`/`RELEASE_PLEASE_TOKEN` are optional GitHub secrets referenced by workflows only.
