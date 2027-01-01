---
name: fix-importer
description: Fix JEE Test Analyzer's Physics Wallah import when it breaks or reads wrong data: questions missing, import stuck, wrong status/answer/marks, raw IDs instead of subject or chapter names, wrong test name. Use when the user reports an import problem or PW changed its Solutions page.
---

# Fix the Physics Wallah importer

## How an import works

1. `Importer.run(url)` (`src/main/importer.js`) opens a window on session
   `persist:test-platform` (remembered PW login), loads `about:blank`, attaches the CDP
   debugger (`Network`) to capture every JSON response, then loads the URL.
2. It injects `src/scraper/page-reader.js` and polls `__JTA__.pageInfo()` until the
   Solutions page appears (the student may need to log in first; 15-minute timeout),
   selects the **All** tab and reads the question chips.
3. For each chip: `goTo(n)`, then polls `read()` until the shown question number matches
   and question images are loaded (15s max, text-only fallback). Question images are
   downloaded with `ses.fetch`; a screenshot (`questionShot`) is taken only when the
   question has no image. Solution images are deliberately **not** imported (too slow).
4. `applyMeta` (`src/main/subjects.js`) fills subject / chapter / topic / test name from
   the captured JSON, and the payloads are saved to `<data>/debug/<testId>-network.json`.

## DOM selectors (page-reader.js)

| Data | Selector |
|---|---|
| Question chips | `#solutionItem-N button[aria-label="Question N, <Status>"]` |
| Tabs | `[id^="solution-tab-item-"]`, All = `#solution-tab-item-all` |
| Question area | `#questionDescriptionSection` |
| Question image | `img[alt^="Question"]` |
| Status | `#solution-status-result` |
| Correct answer | `#solution-question-correct-answer-label` (range "13 ~ 13" → "13") |
| Student's answer | `#solution-question-input-box` ("~Skipped~" → none) |
| Typed tests: option | `#solution-question-option-N`; label and "Your answer, correct" are in its `.sr-only` text |
| Typed tests: text/formulas | `[class*="htmlContent"]` (MathJax); saved as one picture by `cleanView` + CDP screenshot |
| Solution block | the `h3` "Solution" block, inside the content root or right after it |
| Marks / Type / topic | header `div[class*="rounded-3xl"]` chips: "Marks: x", "Type: x", topic |

## Diagnose

1. Get evidence before changing code: ask the user for the page HTML (DevTools → Elements →
   copy outer HTML of the Solutions area) for DOM problems, or for
   `debug/<testId>-network.json` from the data folder (Settings → open data folder) for
   subject/chapter/name problems. **Warn them it may contain PW account details** and to
   check it (or remove personal fields) before sharing.
2. DOM problem → compare their HTML with the selectors above. Keep selectors defensive:
   fall back instead of throwing, so small layout changes degrade gracefully.
3. Name problem → in the network JSON, find the question by its image UUID
   (`imageKey`), see which ancestor objects hold subject/chapter, and whether the value is
   a name or an ID. `buildDictionary` maps `_id`/`id` → name across all payloads (and
   `{id: name}` maps); `isIdLike` / `isSlug` stop IDs and config keys (like
   `vp-enable-detail-test-analysis-api`) from becoming names. A subject ID that never
   resolves becomes "Subject N" for the student to rename.
4. Existing tests can be repaired without re-importing: the **Re-detect subjects** button (test overview, Subject-wise card) calls
   `redetect(store, id)`, which re-runs `applyMeta` on the saved debug JSON. It only
   replaces values that are empty or ID-like, so user edits survive.

## Fix and prove it

1. **Reproduce in the fixture first.** Change `test/fixture/server.js` so it serves the new
   shape (DOM in `page()`, JSON in `/api/test-meta`, `/api/test-solutions`, `/api/flags`),
   using made-up names and IDs (never the student's real data). Confirm `npm test` fails.
   `/solutions` is the image-based page, `/typed` the one with typed questions and formulas.
2. Fix `page-reader.js`, `importer.js` or `subjects.js`.
3. Add or adjust assertions in `test/e2e.js` (import checks near the top, re-detect checks
   after), run `npm test` until it passes, and look at `test/output/question.png`.
4. Commit (see the `develop` skill), then ship it with the `release` skill so installed
   apps get the fix. Tell the user to press **Re-detect subjects** on affected tests, or re-import:
   re-importing the same link keeps their notes, tags and images.
