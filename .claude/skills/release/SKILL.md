---
name: release
description: Release a new version of JEE Test Analyzer so installed apps auto-update. Use when the user asks to release, publish, ship, push an update to users, or bump the version (patch/minor/major).
---

# Release a new version

Releases are driven by the version number in `package.json`. Pushing to `main` always runs
the tests; if `v<version>` has **no GitHub Release yet**, `.github/workflows/build.yml` also
builds Windows/macOS/Linux installers and publishes the release. Installed Windows (NSIS)
and Linux AppImage copies then update themselves (electron-updater, GitHub provider).
Do not create git tags by hand: the workflow's `gh release create --target <sha>` makes the tag.

## Steps

1. **Pick the version.** Argument may be `patch` (default), `minor`, `major` or an exact
   `X.Y.Z`. Read the current `"version"` from `package.json`. It must be higher than the
   latest release, or users won't be offered it:
   ```bash
   gh api repos/Hrideshsrivastava/jee-test-analyzer/releases/latest -q .tag_name
   ```
2. **Make sure the work is in.** `git status` must be clean apart from the version bump;
   commit any finished feature work first (see the `develop` skill).
3. **Run the tests locally**: `npm test` (E2E under xvfb, ~1–2 min). Stop if it fails.
4. **Bump the version** in both `package.json` (`"version"`) and `package-lock.json`
   (the root `"version"` on line 3 and `packages[""].version`). Keep them identical.
5. **Commit and push** to `main`:
   ```bash
   git add package.json package-lock.json
   git commit -m "Release X.Y.Z"   # plus the session's attribution trailer lines
   git push origin main
   ```
   Retry the push on network errors (2s, 4s, 8s, 16s).
6. **Watch the workflow** (takes ~10–15 min; run it in the background):
   ```bash
   gh run list --repo Hrideshsrivastava/jee-test-analyzer --limit 3
   gh run watch <run-id> --repo Hrideshsrivastava/jee-test-analyzer --exit-status --interval 30
   gh run view <run-id> --repo Hrideshsrivastava/jee-test-analyzer --json jobs -q '.jobs[]|.name+": "+.conclusion'
   ```
   Jobs: `check` → `test` → `build` (windows/macos/ubuntu) → `release`.
7. **Verify the release assets** with the REST API (`gh release view` uses GraphQL, which
   is blocked in Claude Code cloud sessions):
   ```bash
   gh api repos/Hrideshsrivastava/jee-test-analyzer/releases/tags/vX.Y.Z -q '.html_url, (.assets[]|.name)'
   ```
   Expect all of: `JEE-Test-Analyzer-Setup-X.Y.Z.exe` (+ `.blockmap`),
   `JEE-Test-Analyzer-X.Y.Z-arm64.dmg` / `.zip` (+ blockmaps),
   `JEE-Test-Analyzer-X.Y.Z-x86_64.AppImage`, `JEE-Test-Analyzer-X.Y.Z-amd64.deb`,
   `latest.yml`, `latest-mac.yml`, `latest-linux.yml`.
   A missing `latest*.yml` means installed apps won't find the update.

## If something fails

- **A build job fails**: `gh run view <id> --log-failed --repo ...`. Fix, commit, push again
  with the *same* version: the release job re-uploads files with `--clobber`.
- **Release job 403**: usually two overlapping runs; the `concurrency` group should prevent
  it. Re-run with `gh run rerun <id> --failed --repo ...`.
- **Already released a broken version**: never edit it in place for users; bump to the next
  patch and release again.

## Tell the user

Link the release, list the assets, and remind them: Windows installer and AppImage update
automatically (checked 5s after start and every 4h, installed on restart/quit); Mac and
`.deb` users download the new file from the Releases page. User data
(`%APPDATA%\JEE Test Analyzer\data` etc.) is never touched by updates.
