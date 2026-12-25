---
name: develop
description: How to build and verify a change in JEE Test Analyzer (Electron app). Use when adding a feature, fixing a bug or changing the UI, importer, storage or updater, before committing.
---

# Develop and verify a change

## Map of the code

| Area | File |
|---|---|
| App window, IPC handlers, `jta://img/<testId>/<file>` protocol, right-click menu | `src/main/main.js` |
| Bridge exposed to the UI as `window.api` (contextIsolation) | `src/main/preload.js` |
| Import: opens the PW page in `persist:test-platform`, clicks every question, captures JSON via CDP | `src/main/importer.js` |
| In-page DOM reader `window.__JTA__` (selectors) | `src/scraper/page-reader.js` |
| Subject/chapter/test-name detection from captured JSON | `src/main/subjects.js` |
| JSON + image storage, attachments, backup export/import | `src/main/store.js` |
| Auto-update (electron-updater) | `src/main/updater.js` |
| UI: timed attempts, grading, results | `src/ui/attempts.js` |
| UI: hash router, all views | `src/ui/app.js`, `src/ui/index.html`, `src/ui/styles.css` |
| Fixture site imitating the PW Solutions page and APIs | `test/fixture/server.js` |
| E2E checks + screenshots | `test/e2e.js` (launched by `test/run-e2e.js`) |

Rules that matter:
- The UI is plain HTML/CSS/JS, no framework or bundler. Don't add `const api = window.api`
  (it clashes with the contextBridge global); use `window.api` / `api` directly.
- CSP is `img-src 'self' jta: data:`. Local images must go through the `jta:` protocol.
- Storage writes are atomic (tmp + rename). Never change the on-disk shape in a way that
  breaks existing users' data; migrate on read if needed. Data lives in
  `<userData>/data`, overridable with `JTA_DATA_DIR`.
- Re-importing the same `sourceUrl` must keep the student's analysis, attachments and edits.
- Node 24 (`.nvmrc`), Electron 33.

## Verify

1. Syntax: `node --check <file>` for every changed JS file.
2. Full E2E: `npm test`. It starts the fixture on port 4567, imports with the real importer
   inside Electron (`JTA_E2E=1`, temp `JTA_DATA_DIR`, `xvfb-run` when there's no DISPLAY,
   `--no-sandbox` as root/CI), asserts the saved data, drives the UI and writes screenshots
   to `test/output/` (git-ignored). Run it in the background with output to a log file and
   grep for `✓|✗`; exit 0 means pass.
3. **Add a check to `test/e2e.js` for every user-visible change.** Patterns used there:
   - `const js = (c) => win.webContents.executeJavaScript(c)`; navigate with
     `location.hash = '#/test/<id>/q/<n>'`, then `await sleep(700)`.
   - Read the question number from a chip's `href` (`/q/<n>`), not its text: chips also
     contain the analysed dot and ★.
   - Order matters: later checks assume the page earlier steps left open. Put new UI
     checks where they don't change the page under a following check.
   - Screenshot extra states with `capturePage()` into `out`.
4. **Look at the screenshots** (`test/output/home.png`, `overview.png`, `question.png`,
   `revision.png`, `settings.png`, plus any you add) with the Read tool before claiming a UI
   change works.
5. To try it by hand: `npm run fixture` in one terminal, `npm start` in another, import
   `http://127.0.0.1:4567/solutions`.

## Commit

- Commit to `main` with a message explaining what changed for students, ending with the
  session's attribution lines. Never put the user's email or personal details in commits,
  code or test data (use placeholders).
- Pushing to `main` only runs tests unless the version is new. To ship it to installed
  apps, use the `release` skill.
- Update `README.md` when features or the release process change.
